---
name: 2026-11-28-network-topology-fact-table
layer: decisions
status: implemented
description: 基础设施与网络拓扑独立成第二张事实表 .network-topology.yaml，带证据等级与专属 structcheck 门禁，应用服务拓扑仍只在 .service-matrix.yaml
---
# 决策：基础设施与网络拓扑独立成第二张事实表

## 问题

「东西到底跑在哪台机器、请求走哪一层」这类事实此前散在四处，且没有一处可被门禁核对：

- `.service-matrix.yaml` 的 `externals.*.note` 里夹着节点与主机的口头描述；
- `context/team/local-env.md`、`context/team/pangolin-tunnel.md`、`docs/INFRASTRUCTURE-OPERATIONS.md` 各写一段；
- 交接材料另起一份 `Agent.md` + `network-topology.yaml`，不进 Git、不进评审。

后果在 2026-11-28 的具体表现：交接材料把 Kubernetes 节点写成 `node101/102/103 = 192.168.3.101–103`，
而 `kubectl get nodes -o wide` 实测是 `k1/k2/k3 = 10.10.21.161–163`；同一份材料里公网云 `node3`
（Pangolin 宿主机）与 Kubernetes `k3` 是两台完全不同的机器。旧的错误编号就写在本仓
`.service-matrix.yaml` 的 `externals.minio.note` 里，**没有任何检查会因为它过期而变红**。

两个失败模式：一是**身份混淆**（把云主机别名当 K8s 节点），二是**入口层混淆**（把 Pangolin
描述成 Cilium Gateway，或假设所有流量过同一个 Gateway）。两者都不产生编译或配置错误，
只在排障时把人引到错误的机器或错误的层上。

## 决策

新增仓库根的第二张事实表 `.network-topology.yaml`，与 `.service-matrix.yaml` 平级、互不搬迁内容：

- **判据分工**：应用服务拓扑（注册名/前缀/依赖/鉴权路径）留 matrix；基础设施与网络
  （节点、CNI、Gateway API、LoadBalancer、NetworkPolicy、Pangolin·Newt、公网云、环境隔离）进新表。
- **纪律写在文件头**，与 matrix 同构：只记事实不记理由/进度/凭据；每条事实带
  `confirmed_snapshot` / `user_confirmed` / `reported_unverified` / `needs_confirmation` /
  `historical_conflict` / `not_established` / `resolved` 七档之一，引用时照抄、不得推断升级；
  旧记录与快照冲突时保留冲突项，用新证据裁决后写 `resolution`。
- **不记实时计数**（route 条数、Pod 数），只记结构形状；实时状态用文件里的
  `discovery.read_only_commands` 现查。触发原因：交接快照只抄了 2 个 LoadBalancer Service，
  实测 6 个——静态表抄实时清单必然缺项。
- **门禁** [`../../../backend/structcheck/netcheck_test.go`](../../../backend/structcheck/netcheck_test.go)：独立 struct（不扩 `serviceMatrix`）、
  `KnownFields(true)` 严格解码、status 枚举、节点/Gateway/云主机 id 唯一性、
  Gateway 地址与 LoadBalancer 地址**双向**核对、`pangolin.host_ref` 悬挂引用、
  任何 IP 字面量必须是私有网段。负向测试逐条锚在真实文件文本上，锚点消失即失败。
- **AGENTS.md 只放指针与两条禁设规则**（`node3` ≠ `k3`；Pangolin/Newt 与 Cilium Gateway 是两层）。
  该文件有 13000 字节硬预算，容不下完整规则集——完整版在 YAML 文件头。
- **接线**：GitLab `backend` job 与 GitHub `backend-gate` 的路径触发都包含新文件；
  `context/INDEX.md`、`context/team/runbook.md` §0.1、`STACK.md` 各加一条指针。
- 同日用 `kubectl get nodes -o wide` 裁决并修正了 matrix 里那条旧节点编号。

## 考虑过的替代方案

- **全部塞进 `.service-matrix.yaml`** — 两份表的判据不同（应用接线 vs 物理机与入口层），
  混在一起会把「查服务拓扑」从 10 个服务变成一张混杂表；`structcheck_test.go` 的
  `serviceMatrix` 也会被迫承载两套语义，违背它「只核对接线」的边界。
- **只写成 `docs/` 或 `context/` 文档** — 不可校验。本次事故正是「旧 note 无门禁」的直接结果；
  只写文档等于把事实交给下一个人重新发现。
- **沿用仓外的 `Agent.md` + `network-topology.yaml`（Downloads 目录）** — 不进 Git、不进评审、
  无门禁；且拓扑里会出现内网地址，`verify-public-ips.py` 只有在仓库内才能守住「公网 IP 不入库」。
- **在 CI 里跑 kubectl 与静态表比对** — CI 没有集群凭据，且会违反「静态门禁不冒充运行态」
  （`verify-context.sh` 的定位是文档与结构，不是 live state）。只保留只读命令清单，由人执行并回写 `as_of`。
- **把第 6 条判据做成「每个 Gateway 必须有 LB Service」的单向检查** — 单向会漏掉「Gateway 加了、
  LB 漏抄」这一侧的缺项；2026-11-28 的缺项恰好就是这个方向，所以做成双向。

## 后果

- 每新增节点 / Gateway / 云主机，要同时改 `.network-topology.yaml` 并跑
  `cd backend && go test -count=1 ./structcheck/...`；地址与引用错了会立刻红。
- 表里每条事实都要维护 status，人工成本比自由散文高——这是故意的，含糊的说法正是本次事故的来源。
- 静态门禁不证明运行态：`Programmed=True` 不等于公网可达，Pangolin 的 DNS/resource/TLS 终止点
  仍是 `needs_confirmation`，`node3` 与集群物理机的关系也仍是 `not_established`。
- AGENTS.md 已到 12998 / 13000 字节，**下一次往 AGENTS.md 加内容必须先删**；
  这条约束现在由 `[BUDGET]` 强制，不是建议。
- `.network-topology.yaml` 与 matrix 都在仓库根、都被 structcheck 读，任一份改名都要同步
  `matrixPath` / `networkTopologyPath` 两处常量。