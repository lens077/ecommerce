#!/usr/bin/env bash
# 一条命令把全部工作负载(10 个后端 + 2 个前端)交付到集群。形状参照 config-center 的
# scripts/deploy-k8s.sh：先把「集群里那些不在 Git 的前置状态」补齐，再 apply。
#
# helm/ 与 backend/services/*/deploy/{base,overlays/prod} 裸 manifest 是同一套对象的两种写法
# (scripts/verify-deploy-parity.sh 强制等价)；本脚本走 helm 那份，`make k8s-pre-all` 走裸那份，
# 两条路径收敛到同一状态。
#
# 环境（DEPLOY_ENV，默认 pre）：pre 用 helm/values.yaml；prod 再叠 helm/values-prod.yaml（只写差异）。
# 裸侧对应 backend/services/*/deploy/base（pre）与 deploy/overlays/prod。2026-09-15 起没有 dev 层。
#
# 两种模式（DEPLOY_MODE）：
#   helm   默认。渲染 helm/ 并 apply —— 与 ArgoCD 同一份 chart，
#          用于 ArgoCD 不可用、或想在本机先看 diff 时。
#   argocd 只补前置状态，apply argocd-{proj,repo,app}.yml，剩下交给 ArgoCD 拉。
# DEPLOY_ACTION=delete 时，按 helm/ 渲染结果删除全部工作负载；namespace、
# tcr-pull-secret 与 pg-ca-cert 仍保留。
#
# 前置状态指这些（此前全靠手敲 kubectl，不在 Git 里，换个集群就丢）：
#   - ecommerce 命名空间
#   - tcr-pull-secret：TCR 是私有仓库，没有它所有 Pod 都 ImagePullBackOff
#   - pg-ca-cert：Postgres 走 verify-ca，缺了连不上库
#   - otel-auth：OTLP 鉴权头（OTEL_EXPORTER_OTLP_HEADERS 与网关的 *_GATEWAY）。2026-10-07 起
#     是仓外静态 Secret，不再由 ESO/ExternalSecret 物化；值从采集端 opentelemetry/otlp-public-auth
#     现取（公网 OTLP 接收端只认这一个 token），不落盘、不进 Git
#   - ecommerce-config-source-pre：含机器 token 的 10 份 Config Center selector，
#     必须由操作者在集群创建，不落盘、不进 Git（与 helm/values.yaml global.configSource.secretName 一致）
#
# 用法：
#   scripts/deploy-k8s.sh                      # helm 模式，渲染并 apply
#   DRY_RUN=1 scripts/deploy-k8s.sh            # 只看会动什么（server-side dry-run）
#   DEPLOY_MODE=argocd scripts/deploy-k8s.sh   # 交给 ArgoCD
#   DEPLOY_ACTION=delete scripts/deploy-k8s.sh # 卸载全部微服务
#   SERVICES="cart order" scripts/deploy-k8s.sh  # 只部分服务（helm 模式）
#   DEPLOY_ENV=prod KUBE_CONTEXT=… scripts/deploy-k8s.sh  # prod（values.yaml + values-prod.yaml）
set -Eeuo pipefail

script_dir="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
repo_root="$(cd -- "${script_dir}/.." && pwd)"

deploy_mode="${DEPLOY_MODE:-helm}"
deploy_env="${DEPLOY_ENV:-pre}"
values_args=(-f "${repo_root}/helm/values.yaml")
if [[ "${deploy_env}" != "pre" ]]; then
  [[ -f "${repo_root}/helm/values-${deploy_env}.yaml" ]] || { echo "缺少 helm/values-${deploy_env}.yaml" >&2; exit 1; }
  values_args+=(-f "${repo_root}/helm/values-${deploy_env}.yaml")
fi
deploy_action="${DEPLOY_ACTION:-apply}"
namespace="${NAMESPACE:-ecommerce}"
kube_context="${KUBE_CONTEXT:-}"
registry="${TCR_REGISTRY:-ccr.ccs.tencentyun.com}"
pg_ca_file="${PG_CA_FILE:-${repo_root}/backend/services/cart/pg_ca_pem.crt}"
dry_run="${DRY_RUN:-}"
services="${SERVICES:-}"
postgres_egress_cidr=""

case "${deploy_mode}" in
  helm | argocd) ;;
  *)
    echo "DEPLOY_MODE 必须是 helm 或 argocd，收到：${deploy_mode}" >&2
    exit 1
    ;;
esac

case "${deploy_action}" in
  apply | delete) ;;
  *)
    echo "DEPLOY_ACTION 必须是 apply 或 delete，收到：${deploy_action}" >&2
    exit 1
    ;;
esac

if [[ "${deploy_action}" == "delete" && "${deploy_mode}" != "helm" ]]; then
  echo "DEPLOY_ACTION=delete 仅支持 helm 模式" >&2
  exit 1
fi

if [[ "${deploy_env}" == "prod" ]]; then
  [[ -n "${kube_context}" ]] || { echo "prod requires explicit KUBE_CONTEXT" >&2; exit 1; }
  [[ "${deploy_mode}" == "helm" ]] || { echo "prod ArgoCD application is not configured" >&2; exit 1; }
fi

kubectl_cmd=(kubectl)
if [[ -n "${kube_context}" ]]; then
  kubectl_cmd+=(--context "${kube_context}")
fi

kubectl_apply_cmd=(apply)
kubectl_delete_cmd=(delete)
if [[ -n "${dry_run}" ]]; then
  kubectl_apply_cmd+=(--dry-run=server)
  kubectl_delete_cmd+=(--dry-run=server)
  echo "== DRY RUN：只打印将要发生的变更，不落盘"
fi

need() {
  command -v "$1" >/dev/null 2>&1 || {
    echo "缺少命令：$1" >&2
    exit 1
  }
}
need kubectl
need yq
[[ "${deploy_mode}" == "helm" ]] && need helm
postgres_egress_cidr="$("${script_dir}/resolve-postgres-egress-cidr.sh")"
# 2026-12-31: 迁出到云主机的中间件/边缘入口 CIDR（不入 Git，按 SSH 别名解析）。
edge_egress_cidr="$("${script_dir}/resolve-ssh-alias-cidr.sh" node7)"
dragonfly_egress_cidr="$("${script_dir}/resolve-ssh-alias-cidr.sh" node1)"
elasticsearch_egress_cidr="$("${script_dir}/resolve-ssh-alias-cidr.sh" node5)"

if [[ "${deploy_action}" == "delete" ]]; then
  echo "== helm 渲染并删除全部微服务（保留 namespace 与前置 Secret）"
  helm template ecommerce "${repo_root}/helm" --namespace "${namespace}" "${values_args[@]}" \
    --set-string "global.postgresEgressCIDR=${postgres_egress_cidr}" \
    --set-string "global.edgeEgressCIDR=${edge_egress_cidr}" \
    --set-string "global.dragonflyEgressCIDR=${dragonfly_egress_cidr}" \
    --set-string "global.elasticsearchEgressCIDR=${elasticsearch_egress_cidr}" |
    yq 'select(.metadata.annotations."argocd.argoproj.io/hook" != "PreSync")' |
    "${kubectl_cmd[@]}" "${kubectl_delete_cmd[@]}" --ignore-not-found=true \
      --namespace "${namespace}" -f -
  if [[ -z "${dry_run}" ]]; then
    echo "✅ 全部微服务已卸载"
    echo "   注意：若 ArgoCD 自动同步仍开启，它会重新创建这些资源"
  fi
  exit 0
fi

# 命名空间
echo "== 命名空间 ${namespace}"
"${kubectl_cmd[@]}" create namespace "${namespace}" --dry-run=client -o yaml |
  "${kubectl_cmd[@]}" "${kubectl_apply_cmd[@]}" -f -

# TCR 拉取凭据
# 凭据从本机 docker 凭据助手取，不落盘、不进 Git。已存在则跳过，
# 避免每次部署都改写 Secret（改写会让所有 Pod 下次调度时重新拉镜像）。
if "${kubectl_cmd[@]}" get secret tcr-pull-secret -n "${namespace}" >/dev/null 2>&1; then
  echo "== tcr-pull-secret 已存在，跳过（要轮换请先 kubectl delete secret tcr-pull-secret）"
else
  echo "== 创建 tcr-pull-secret（凭据取自本机 docker login ${registry}）"
  cred="$(printf '%s' "${registry}" | docker-credential-desktop get 2>/dev/null || true)"
  if [[ -z "${cred}" ]]; then
    echo "取不到 ${registry} 的 docker 凭据，请先 docker login ${registry}" >&2
    exit 1
  fi
  "${kubectl_cmd[@]}" create secret docker-registry tcr-pull-secret \
    --namespace="${namespace}" \
    --docker-server="${registry}" \
    --docker-username="$(jq -r '.Username' <<<"${cred}")" \
    --docker-password="$(jq -r '.Secret' <<<"${cred}")" \
    --dry-run=client -o yaml |
    "${kubectl_cmd[@]}" "${kubectl_apply_cmd[@]}" -f -
fi

# Postgres CA
# 各服务的 configs/pg_ca_pem.crt 是同一份 CA，取任意一份即可
if [[ -f "${pg_ca_file}" ]]; then
  echo "== pg-ca-cert"
  "${kubectl_cmd[@]}" create secret generic pg-ca-cert \
    --namespace="${namespace}" \
    --from-file="pg_ca.crt=${pg_ca_file}" \
    --dry-run=client -o yaml | "${kubectl_cmd[@]}" "${kubectl_apply_cmd[@]}" -f -
else
  echo "!! 找不到 ${pg_ca_file}，跳过 pg-ca-cert；服务连库会因 verify-ca 失败" >&2
fi

# OTLP 鉴权头（静态 Secret otel-auth，两个 key：服务用 OTEL_EXPORTER_OTLP_HEADERS，
# 网关用 OTEL_EXPORTER_OTLP_HEADERS_GATEWAY）
# 2026-10-07 起不再由 ESO/ExternalSecret 物化：原来那份引用的 ClusterSecretStore/vault 在集群里
# 根本不存在（只有 openbao/openbao-push），09-24 起一直 SecretSyncedError、Secret 从未生成。
# 公网 OTLP 接收端（opentelemetry/otlp-public-auth 的 bearertokenauth）只认一个 token，所以两个 key
# 取同一个值；token 在这里现取现用，不落盘、不进 Git。
# 已存在则跳过，理由与 tcr-pull-secret 相同：反复改写 Secret 会让 Pod 下次调度时重新读取。
if "${kubectl_cmd[@]}" -n "${namespace}" get secret otel-auth >/dev/null 2>&1; then
  echo "== otel-auth 已存在，跳过（要轮换请先 kubectl -n ${namespace} delete secret otel-auth）"
else
  otlp_token="$("${kubectl_cmd[@]}" -n opentelemetry get secret otlp-public-auth \
    -o jsonpath='{.data.token}' 2>/dev/null | base64 -d 2>/dev/null || true)"
  if [[ -z "${otlp_token}" ]]; then
    echo "!! 取不到 opentelemetry/otlp-public-auth 的 token，跳过 otel-auth；" \
      "指向公网 OTLP 入口的遥测会被 401 静默丢弃（业务进程不受影响）" >&2
  else
    echo "== otel-auth（静态 Secret，值取自 opentelemetry/otlp-public-auth）"
    "${kubectl_cmd[@]}" create secret generic otel-auth \
      --namespace="${namespace}" \
      --from-literal="OTEL_EXPORTER_OTLP_HEADERS=Authorization=Bearer%20${otlp_token}" \
      --from-literal="OTEL_EXPORTER_OTLP_HEADERS_GATEWAY=Authorization=Bearer%20${otlp_token}" \
      --dry-run=client -o yaml | "${kubectl_cmd[@]}" "${kubectl_apply_cmd[@]}" -f -
  fi
fi

# Config Center selector 含机器 token，不能由仓库内容生成。部署入口只校验它存在，
# 避免先滚掉健康 Pod，才发现新 Pod 因缺 selector 无法启动。
config_source_secret="$(helm template ecommerce "${repo_root}/helm" "${values_args[@]}" --set-string global.postgresEgressCIDR=203.0.113.1/32 \
  --set-string global.edgeEgressCIDR=203.0.113.2/32 \
  --set-string global.dragonflyEgressCIDR=203.0.113.3/32 \
  --set-string global.elasticsearchEgressCIDR=203.0.113.4/32 \
  --show-only charts/cart/templates/deployment.yaml | yq -r '.spec.template.spec.volumes[] | select(.name=="config-source") | .secret.secretName')"
if ! "${kubectl_cmd[@]}" get secret "${config_source_secret}" -n "${namespace}" >/dev/null 2>&1; then
  echo "缺少 ${namespace}/${config_source_secret}；请先创建不入库的 Config Center selector Secret" >&2
  exit 1
fi

# 交付
if [[ "${deploy_mode}" == "argocd" ]]; then
  echo "== apply ArgoCD 清单（AppProject / repo / ApplicationSet）"
  for f in argocd-proj.yml argocd-repo.yml; do
    "${kubectl_cmd[@]}" "${kubectl_apply_cmd[@]}" -f "${repo_root}/${f}"
  done
  rendered_app="$(mktemp "${TMPDIR:-/tmp}/ecommerce-argocd-app.XXXXXX")"
  trap 'rm -f "${rendered_app}"' EXIT
  sed "s|__POSTGRES_EGRESS_CIDR__|${postgres_egress_cidr}|g" \
    "${repo_root}/argocd-app.yml" > "${rendered_app}"
  "${kubectl_cmd[@]}" "${kubectl_apply_cmd[@]}" -f "${rendered_app}"
  echo "✅ 已交给 ArgoCD。看状态：kubectl get application -n argocd"
  exit 0
fi

echo "== helm 渲染并 apply（env=${deploy_env}；与 make k8s-${deploy_env}-all 的裸 manifest 等价）"
helm_args=(template ecommerce "${repo_root}/helm" --namespace "${namespace}" "${values_args[@]}"
  --set-string "global.postgresEgressCIDR=${postgres_egress_cidr}"
  --set-string "global.edgeEgressCIDR=${edge_egress_cidr}"
  --set-string "global.dragonflyEgressCIDR=${dragonfly_egress_cidr}"
  --set-string "global.elasticsearchEgressCIDR=${elasticsearch_egress_cidr}")
if [[ -n "${services}" ]]; then
  # 只开指定的几个：先把全部（含 frontend / consumer-next 两个前端子 chart）关掉，再逐个打开
  for s in $(yq -r 'keys | .[] | select(. != "global")' "${repo_root}/helm/values.yaml"); do
    helm_args+=(--set "${s}.enabled=false")
  done
  for s in ${services}; do helm_args+=(--set "${s}.enabled=true"); done
  echo "   只部署：${services}"
fi
# Helm template | kubectl apply 不执行 hook；必须显式运行并等迁移成功。
# 2026-09-24 readiness 绿但 SQL 缺表，不能再把这一步留给人工手顺。
DEPLOY_ENV="${deploy_env}" NAMESPACE="${namespace}" KUBE_CONTEXT="${kube_context}" \
  DRY_RUN="${dry_run}" bash "${script_dir}/deploy-db-migrations.sh"
helm "${helm_args[@]}" |
  yq 'select(.metadata.annotations."argocd.argoproj.io/hook" != "PreSync")' |
  "${kubectl_cmd[@]}" "${kubectl_apply_cmd[@]}" -n "${namespace}" -f -

if [[ -z "${dry_run}" ]]; then
  echo "✅ 已 apply。看状态：kubectl get pods -n ${namespace}"
  echo "   注意：本路径与 ArgoCD 互斥 —— ArgoCD 若在自动同步，它会把手改的部分同步回去"
fi
