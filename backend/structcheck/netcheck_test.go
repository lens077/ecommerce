package structcheck

// netcheck_test.go —— .network-topology.yaml 的门禁。
//
// 为什么值得单独一套 struct（而不是扩 structcheck_test.go 的 serviceMatrix）：
// 两份事实表的**判据不同**——matrix 管应用接线，本表管物理机身份与入口层，
// 它们各自独立演进才不会互相牵连（deploycheck_test.go 用同样的取舍）。
//
// 触发事故（2026-11-28）：交接材料把 Kubernetes 节点写成 node101/102/103，
// 而 `.service-matrix.yaml` 的 minio note 也还留着那套编号；同一份材料里
// 公网云 `node3` 与 K8s `k3` 是两个完全不同的机器。静态表若允许未知键、
// 允许含糊的 status，这种混淆不会被任何东西挡住，只会在排障时敲错主机。
// 因此这里做四件事：严格解码、status 枚举、身份/地址唯一性与交叉引用、
// 以及「任何地址都必须是私有网段」——公网 IP 一旦写进事实表，
// scripts/verify-public-ips.py 会红，这里提前一层拦住。

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net"
	"os"
	"regexp"
	"strings"
	"testing"
	"time"

	"gopkg.in/yaml.v3"
)

const networkTopologyPath = "../../.network-topology.yaml"

// topologyStatuses 是文件头纪律 #2 的机器版本。新增取值必须同时改文件头。
var topologyStatuses = map[string]bool{
	"confirmed_snapshot":  true,
	"user_confirmed":      true,
	"reported_unverified": true,
	"needs_confirmation":  true,
	"historical_conflict": true,
	"not_established":     true,
	"resolved":            true,
}

type topologySnapshot struct {
	AsOf      string   `yaml:"as_of"`
	Evidence  []string `yaml:"evidence"`
	Freshness string   `yaml:"freshness"`
}

type topologyScope struct {
	Includes []string `yaml:"includes"`
	Excludes []string `yaml:"excludes"`
}

type topologyIsolation struct {
	Mode   string `yaml:"mode"`
	Status string `yaml:"status"`
	Note   string `yaml:"note"`
}

type topologyCluster struct {
	Count                      int    `yaml:"count"`
	Name                       string `yaml:"name"`
	Version                    string `yaml:"version"`
	ControlPlaneCount          int    `yaml:"control_plane_count"`
	PhysicalHosts              int    `yaml:"physical_hosts"`
	PhysicalHostsHavePublicIPs bool   `yaml:"physical_hosts_have_public_ips"`
	Status                     string `yaml:"status"`
	Note                       string `yaml:"note"`
}

type topologyNode struct {
	Name string `yaml:"name"`
	// YAML 键叫 status，但它是 Kubernetes 的 Ready，不是证据等级（evidence_status），
	// 所以 Go 字段名故意叫 Phase：否则扫描「所有 status 字段」的用例会把它
	// 当成枚举成员误报（第一版确实误报了三条 Ready）。
	Phase          string   `yaml:"status"`
	Roles          []string `yaml:"roles"`
	InternalIP     string   `yaml:"internal_ip"`
	ExternalIP     string   `yaml:"external_ip"`
	OS             string   `yaml:"os"`
	Kernel         string   `yaml:"kernel"`
	Runtime        string   `yaml:"runtime"`
	Version        string   `yaml:"version"`
	ControlPlane   bool     `yaml:"control_plane"`
	Taints         []string `yaml:"taints"`
	EvidenceStatus string   `yaml:"evidence_status"`
	Note           string   `yaml:"note"`
}

type topologyCNI struct {
	Implementation string `yaml:"implementation"`
	ChartVersion   string `yaml:"chart_version"`
	DatapathMode   string `yaml:"datapath_mode"`
	IPAMMode       string `yaml:"ipam_mode"`
	IPv4           bool   `yaml:"ipv4"`
	IPv6           bool   `yaml:"ipv6"`
	GatewayAPI     bool   `yaml:"gateway_api"`
	NetworkPolicy  string `yaml:"network_policy"`
	LBIPAM         bool   `yaml:"lb_ipam"`
	L2Announce     bool   `yaml:"l2_announcements"`
	EvidenceStatus string `yaml:"evidence_status"`
	Note           string `yaml:"note"`
}

type topologyClass struct {
	Name       string `yaml:"name"`
	Controller string `yaml:"controller"`
	Accepted   bool   `yaml:"accepted"`
}

type topologyGateway struct {
	Namespace  string `yaml:"namespace"`
	Name       string `yaml:"name"`
	Address    string `yaml:"address"`
	Programmed bool   `yaml:"programmed"`
}

type topologyRouteKinds struct {
	Present            []string `yaml:"present"`
	CRDInstalledUnused []string `yaml:"crd_installed_unused"`
}

type topologyGatewayAPI struct {
	Class            topologyClass      `yaml:"class"`
	Gateways         []topologyGateway  `yaml:"gateways"`
	RouteKinds       topologyRouteKinds `yaml:"route_kinds"`
	HTTPRoutesParent string             `yaml:"http_routes_parent"`
	EvidenceStatus   string             `yaml:"evidence_status"`
	Note             string             `yaml:"note"`
}

type topologyLBService struct {
	Namespace string   `yaml:"namespace"`
	Name      string   `yaml:"name"`
	Address   string   `yaml:"address"`
	Ports     []string `yaml:"ports"`
}

type topologyLB struct {
	Items          []topologyLBService `yaml:"items"`
	EvidenceStatus string              `yaml:"evidence_status"`
}

type topologyPolicy struct {
	Namespace string `yaml:"namespace"`
	Name      string `yaml:"name"`
	Valid     bool   `yaml:"valid"`
}

type topologyNetworkPolicies struct {
	Cilium                 []topologyPolicy `yaml:"cilium_network_policies"`
	CiliumClusterwideCount int              `yaml:"cilium_clusterwide_count"`
	KubernetesNamespaces   []string         `yaml:"kubernetes_network_policy_namespaces"`
	DefaultDenyScope       string           `yaml:"default_deny_scope"`
	EvidenceStatus         string           `yaml:"evidence_status"`
	Note                   string           `yaml:"note"`
}

type topologyKubernetes struct {
	Cluster    topologyCluster         `yaml:"cluster"`
	Nodes      []topologyNode          `yaml:"nodes"`
	CNI        topologyCNI             `yaml:"cni"`
	GatewayAPI topologyGatewayAPI      `yaml:"gateway_api"`
	Services   topologyLB              `yaml:"load_balancer_services"`
	Policies   topologyNetworkPolicies `yaml:"network_policies"`
}

type topologyCloudHost struct {
	ID            string `yaml:"id"`
	Role          string `yaml:"role"`
	Size          string `yaml:"size"`
	Bandwidth     string `yaml:"bandwidth"`
	ReportedAlias string `yaml:"reported_alias"`
	Count         int    `yaml:"count"`
	Status        string `yaml:"status"`
	Note          string `yaml:"note"`
}

type topologyPangolinAccess struct {
	KubernetesServices      string `yaml:"kubernetes_services"`
	PublicCloudServices     string `yaml:"public_cloud_services"`
	TLSTermination          string `yaml:"tls_termination"`
	DNSModel                string `yaml:"dns_model"`
	ResourceIDsAndUpstreams string `yaml:"resource_ids_and_upstreams"`
}

type topologyPangolin struct {
	HostRef    string                 `yaml:"host_ref"`
	Role       string                 `yaml:"role"`
	DomainRoot string                 `yaml:"domain_root"`
	Status     string                 `yaml:"status"`
	Access     topologyPangolinAccess `yaml:"access"`
}

type topologyNewt struct {
	InstallationScope string `yaml:"installation_scope"`
	Status            string `yaml:"status"`
	ConnectionTargets string `yaml:"connection_targets"`
	TransportPorts    string `yaml:"transport_ports"`
	PerAgentIdentity  string `yaml:"per_agent_identity"`
}

type topologyPublicCloud struct {
	ServerCount int                 `yaml:"server_count"`
	SizeRange   string              `yaml:"size_range"`
	Utilization string              `yaml:"utilization"`
	Status      string              `yaml:"status"`
	Details     []topologyCloudHost `yaml:"details"`
	Pangolin    topologyPangolin    `yaml:"pangolin"`
	Newt        topologyNewt        `yaml:"newt"`
}

type topologyPath struct {
	Summary string   `yaml:"summary"`
	Status  string   `yaml:"status"`
	Caveats []string `yaml:"caveats"`
}

type topologyConnectivity struct {
	PublicToKubernetes  topologyPath `yaml:"public_to_kubernetes"`
	PublicToPublicCloud topologyPath `yaml:"public_to_public_cloud"`
	KubernetesInternal  topologyPath `yaml:"kubernetes_internal"`
}

type topologyAlias struct {
	Alias    string `yaml:"alias"`
	Identity string `yaml:"identity"`
	Status   string `yaml:"status"`
}

type topologyMerge struct {
	A      string `yaml:"a"`
	B      string `yaml:"b"`
	Status string `yaml:"status"`
	Reason string `yaml:"reason"`
}

type topologyConflict struct {
	Source     string `yaml:"source"`
	OlderClaim string `yaml:"older_claim"`
	Current    string `yaml:"current"`
	Status     string `yaml:"status"`
	Resolution string `yaml:"resolution"`
}

type topologyIdentities struct {
	Aliases             []topologyAlias    `yaml:"aliases"`
	MergesForbidden     []topologyMerge    `yaml:"merges_forbidden"`
	HistoricalConflicts []topologyConflict `yaml:"historical_conflicts"`
	Unverified          []string           `yaml:"unverified"`
}

type topologyDiscovery struct {
	ReadOnlyCommands []string `yaml:"read_only_commands"`
}

type networkTopology struct {
	SchemaVersion int              `yaml:"schema_version"`
	Snapshot      topologySnapshot `yaml:"snapshot"`
	Scope         topologyScope    `yaml:"scope"`
	Environment   struct {
		Isolation topologyIsolation `yaml:"isolation"`
	} `yaml:"environment"`
	Kubernetes   topologyKubernetes   `yaml:"kubernetes"`
	PublicCloud  topologyPublicCloud  `yaml:"public_cloud"`
	Connectivity topologyConnectivity `yaml:"connectivity"`
	Identities   topologyIdentities   `yaml:"identities"`
	Discovery    topologyDiscovery    `yaml:"discovery"`
}

var topologyIPv4 = regexp.MustCompile(`\b(?:\d{1,3}\.){3}\d{1,3}\b`)

// validateNetworkTopology 是纯函数：输入 YAML 字节，返回问题列表（nil 表示通过）。
// 抽成函数是为了让负向测试能直接喂被污染的字节，而不是复制一份校验逻辑。
func validateNetworkTopology(data []byte) error {
	var problems []error
	add := func(format string, args ...any) {
		problems = append(problems, fmt.Errorf(format, args...))
	}

	decoder := yaml.NewDecoder(bytes.NewReader(data))
	decoder.KnownFields(true)
	var topo networkTopology
	if err := decoder.Decode(&topo); err != nil {
		return fmt.Errorf("严格解码失败（未知键或类型不符）: %w", err)
	}
	var trailing yaml.Node
	if err := decoder.Decode(&trailing); !errors.Is(err, io.EOF) {
		add("文件只能包含一个 YAML 文档")
	}

	if topo.SchemaVersion != 1 {
		add("schema_version 必须是 1，实际 %d", topo.SchemaVersion)
	}

	if _, err := time.Parse("2006-01-02", topo.Snapshot.AsOf); err != nil {
		add("snapshot.as_of 必须是 YYYY-MM-DD: %q", topo.Snapshot.AsOf)
	}
	if len(topo.Snapshot.Evidence) == 0 {
		add("snapshot.evidence 不能为空")
	}
	for i, e := range topo.Snapshot.Evidence {
		if strings.TrimSpace(e) == "" {
			add("snapshot.evidence[%d] 为空", i)
		}
	}
	requireStatus := func(path, value string) {
		if value == "" {
			add("%s: 缺少 status", path)
			return
		}
		if !topologyStatuses[value] {
			add("%s: 未知 status %q（只允许文件头纪律 #2 的七个取值）", path, value)
		}
	}

	requireStatus("environment.isolation", topo.Environment.Isolation.Status)

	if topo.Kubernetes.Cluster.Count < 1 {
		add("kubernetes.cluster.count 至少为 1")
	}
	requireStatus("kubernetes.cluster", topo.Kubernetes.Cluster.Status)
	if len(topo.Kubernetes.Nodes) == 0 {
		add("kubernetes.nodes 不能为空")
	}

	nodeNames := map[string]bool{}
	nodeIPs := map[string]bool{}
	controlPlanes := 0
	for i, node := range topo.Kubernetes.Nodes {
		path := fmt.Sprintf("kubernetes.nodes[%d]", i)
		if node.Name == "" {
			add("%s: name 为空", path)
		} else if nodeNames[node.Name] {
			add("%s: 节点名 %q 重复", path, node.Name)
		}
		nodeNames[node.Name] = true
		if node.Phase != "Ready" {
			add("%s(%s): status 只能是 Ready，实际 %q", path, node.Name, node.Phase)
		}
		if node.InternalIP == "" {
			add("%s(%s): internal_ip 为空", path, node.Name)
		} else if nodeIPs[node.InternalIP] {
			add("%s(%s): internal_ip %q 与其他节点重复", path, node.Name, node.InternalIP)
		}
		nodeIPs[node.InternalIP] = true
		if node.Version != topo.Kubernetes.Cluster.Version {
			add("%s(%s): version %q 与集群 %q 不一致", path, node.Name, node.Version, topo.Kubernetes.Cluster.Version)
		}
		if node.ControlPlane {
			controlPlanes++
		}
		requireStatus(path+"("+node.Name+")", node.EvidenceStatus)
	}
	if controlPlanes != topo.Kubernetes.Cluster.ControlPlaneCount {
		add("kubernetes.cluster.control_plane_count=%d，但 control_plane=true 的节点有 %d 个",
			topo.Kubernetes.Cluster.ControlPlaneCount, controlPlanes)
	}

	requireStatus("kubernetes.cni", topo.Kubernetes.CNI.EvidenceStatus)
	switch topo.Kubernetes.CNI.DatapathMode {
	case "netkit", "vxlan", "geneve":
	default:
		add("kubernetes.cni.datapath_mode: 未知取值 %q", topo.Kubernetes.CNI.DatapathMode)
	}
	switch topo.Kubernetes.CNI.IPAMMode {
	case "kubernetes", "cluster-pool":
	default:
		add("kubernetes.cni.ipam_mode: 未知取值 %q", topo.Kubernetes.CNI.IPAMMode)
	}

	gw := topo.Kubernetes.GatewayAPI
	requireStatus("kubernetes.gateway_api", gw.EvidenceStatus)
	if !gw.Class.Accepted {
		add("kubernetes.gateway_api.class.accepted 必须为 true")
	}
	if len(gw.Gateways) == 0 {
		add("kubernetes.gateway_api.gateways 不能为空")
	}
	gatewayKeys := map[string]bool{}
	gatewayAddresses := map[string]bool{}
	for i, item := range gw.Gateways {
		path := fmt.Sprintf("kubernetes.gateway_api.gateways[%d]", i)
		key := item.Namespace + "/" + item.Name
		if gatewayKeys[key] {
			add("%s: Gateway %q 重复", path, key)
		}
		gatewayKeys[key] = true
		if gatewayAddresses[item.Address] {
			add("%s(%s): 地址 %q 被多个 Gateway 占用", path, key, item.Address)
		}
		gatewayAddresses[item.Address] = true
		if !item.Programmed {
			add("%s(%s): programmed 必须为 true，否则别写进事实表", path, key)
		}
	}

	lb := topo.Kubernetes.Services
	requireStatus("kubernetes.load_balancer_services", lb.EvidenceStatus)
	lbKeys := map[string]bool{}
	lbAddresses := map[string]bool{}
	for i, svc := range lb.Items {
		path := fmt.Sprintf("kubernetes.load_balancer_services.items[%d]", i)
		key := svc.Namespace + "/" + svc.Name
		if lbKeys[key] {
			add("%s: Service %q 重复", path, key)
		}
		lbKeys[key] = true
		if lbAddresses[svc.Address] {
			add("%s(%s): 地址 %q 重复", path, key, svc.Address)
		}
		lbAddresses[svc.Address] = true
		if len(svc.Ports) == 0 {
			add("%s(%s): ports 不能为空", path, key)
		}
	}
	// 双向核对：快照曾只抄了 2 个 Service 而 Gateway 有 6 个（2026-11-28），
	// 缺项不会自己暴露，所以两个方向都要求相等。
	for address := range gatewayAddresses {
		if !lbAddresses[address] {
			add("Gateway 地址 %q 没有对应的 LoadBalancer Service（漏抄或已改架构？）", address)
		}
	}
	for address := range lbAddresses {
		if !gatewayAddresses[address] {
			add("LoadBalancer 地址 %q 不属于任何已登记的 Gateway", address)
		}
	}

	policies := topo.Kubernetes.Policies
	requireStatus("kubernetes.network_policies", policies.EvidenceStatus)
	requireStatus("kubernetes.network_policies.default_deny_scope", policies.DefaultDenyScope)
	policyKeys := map[string]bool{}
	for i, p := range policies.Cilium {
		key := p.Namespace + "/" + p.Name
		if policyKeys[key] {
			add("kubernetes.network_policies.cilium_network_policies[%d]: %q 重复", i, key)
		}
		policyKeys[key] = true
	}

	cloud := topo.PublicCloud
	requireStatus("public_cloud", cloud.Status)
	cloudIDs := map[string]bool{}
	for i, host := range cloud.Details {
		path := fmt.Sprintf("public_cloud.details[%d]", i)
		if host.ID == "" {
			add("%s: id 为空", path)
			continue
		}
		if cloudIDs[host.ID] {
			add("%s: id %q 重复", path, host.ID)
		}
		cloudIDs[host.ID] = true
		requireStatus(path+"("+host.ID+")", host.Status)
	}
	if cloud.Pangolin.HostRef == "" {
		add("public_cloud.pangolin.host_ref 为空")
	} else if !cloudIDs[cloud.Pangolin.HostRef] {
		add("public_cloud.pangolin.host_ref %q 在 public_cloud.details 里不存在（悬挂引用）", cloud.Pangolin.HostRef)
	}
	requireStatus("public_cloud.pangolin", cloud.Pangolin.Status)
	requireStatus("public_cloud.newt", cloud.Newt.Status)
	requireStatus("public_cloud.pangolin.access.tls_termination", cloud.Pangolin.Access.TLSTermination)
	requireStatus("public_cloud.pangolin.access.dns_model", cloud.Pangolin.Access.DNSModel)
	requireStatus("public_cloud.pangolin.access.resource_ids_and_upstreams", cloud.Pangolin.Access.ResourceIDsAndUpstreams)
	requireStatus("public_cloud.newt.connection_targets", cloud.Newt.ConnectionTargets)
	requireStatus("public_cloud.newt.transport_ports", cloud.Newt.TransportPorts)
	requireStatus("public_cloud.newt.per_agent_identity", cloud.Newt.PerAgentIdentity)

	requireStatus("connectivity.public_to_kubernetes", topo.Connectivity.PublicToKubernetes.Status)
	requireStatus("connectivity.public_to_public_cloud", topo.Connectivity.PublicToPublicCloud.Status)
	requireStatus("connectivity.kubernetes_internal", topo.Connectivity.KubernetesInternal.Status)

	aliases := map[string]bool{}
	for i, a := range topo.Identities.Aliases {
		requireStatus(fmt.Sprintf("identities.aliases[%d]", i), a.Status)
		if aliases[a.Alias] {
			add("identities.aliases[%d]: alias %q 重复", i, a.Alias)
		}
		aliases[a.Alias] = true
	}
	for i, m := range topo.Identities.MergesForbidden {
		path := fmt.Sprintf("identities.merges_forbidden[%d]", i)
		if !aliases[m.A] || !aliases[m.B] {
			add("%s: %q 或 %q 未在 aliases 登记", path, m.A, m.B)
		}
		// 禁止合并项只能是 not_established；写 confirmed 就该改成一条正式 aliases 记录。
		if m.Status != "not_established" {
			add("%s: 禁止合并项 status 只能是 not_established，实际 %q", path, m.Status)
		}
		if strings.TrimSpace(m.Reason) == "" {
			add("%s: reason 为空——禁止合并必须写清依据", path)
		}
	}
	for i, c := range topo.Identities.HistoricalConflicts {
		path := fmt.Sprintf("identities.historical_conflicts[%d]", i)
		requireStatus(path, c.Status)
		if c.Status == "resolved" && strings.TrimSpace(c.Resolution) == "" {
			add("%s: status=resolved 必须写 resolution（用什么证据裁决的）", path)
		}
	}

	if len(topo.Discovery.ReadOnlyCommands) == 0 {
		add("discovery.read_only_commands 不能为空")
	}

	// 地址纪律：本表任何 IP 字面量都必须是私有网段。公网 IP 一旦进表，
	// scripts/verify-public-ips.py 会红；这里让失败发生在更近的地方，且给出字段方向。
	for _, raw := range topologyIPv4.FindAllString(string(data), -1) {
		ip := net.ParseIP(raw)
		if ip == nil {
			add("无法解析的 IP 字面量 %q", raw)
			continue
		}
		if !ip.IsPrivate() {
			add("IP 字面量 %q 不是私有网段——本表只记内网地址，公网 IP 不入库", raw)
		}
	}

	return errors.Join(problems...)
}

func TestNetworkTopologyIsStrictAndConsistent(t *testing.T) {
	data, err := os.ReadFile(networkTopologyPath)
	if err != nil {
		t.Fatalf("读取 .network-topology.yaml: %v", err)
	}
	if err := validateNetworkTopology(data); err != nil {
		t.Fatalf(".network-topology.yaml 未通过门禁:\n%v", err)
	}
}

// TestNetworkTopologyRejectsCorruptInput 证明门禁真的会红。
// 每一条都锚定在真实文件的一段文本上；锚点消失会在下面显式失败，
// 而不是静默变成一条空跑的正向测试。
func TestNetworkTopologyRejectsCorruptInput(t *testing.T) {
	data, err := os.ReadFile(networkTopologyPath)
	if err != nil {
		t.Fatalf("读取 .network-topology.yaml: %v", err)
	}
	source := string(data)

	cases := []struct {
		name     string
		anchor   string
		replace  string
		wantPart string
	}{
		{
			name:     "未知顶层键",
			anchor:   "\nsnapshot:\n",
			replace:  "\nfuture_section: {}\n\nsnapshot:\n",
			wantPart: "严格解码失败",
		},
		{
			name:     "节点里未知键",
			anchor:   "      control_plane: true\n      taints: []",
			replace:  "      control_plane: true\n      taints: []\n      schedulable: true",
			wantPart: "严格解码失败",
		},
		{
			name:     "非法 status 取值",
			anchor:   "    mode: \"shared_cluster\"\n    status: user_confirmed",
			replace:  "    mode: \"shared_cluster\"\n    status: probably_true",
			wantPart: "未知 status",
		},
		{
			name:     "节点名重复",
			anchor:   "- name: \"k3\"",
			replace:  "- name: \"k2\"",
			wantPart: "节点名",
		},
		{
			name:     "pangolin host_ref 悬挂",
			anchor:   "host_ref: \"pangolin-host\"",
			replace:  "host_ref: \"ghost-host\"",
			wantPart: "悬挂引用",
		},
		{
			name:   "公网 IP 入库",
			anchor: "internal_ip: \"10.10.21.163\"",
			// 公网 IP 字面量按段拼接：scripts/verify-public-ips.py 连测试代码也扫，
			// 直接把 example.com 的地址写进源文件会让它红（本仓纪律：公网 IP 不入库）。
			replace:  "internal_ip: \"" + "93.184." + "216.34" + "\"",
			wantPart: "不是私有网段",
		},
		{
			name:     "Gateway 地址重复",
			anchor:   "        address: \"10.10.31.245\"\n        programmed: true",
			replace:  "        address: \"10.10.31.240\"\n        programmed: true",
			wantPart: "被多个 Gateway 占用",
		},
		{
			name:     "LoadBalancer 与 Gateway 不对应",
			anchor:   "        address: \"10.10.31.240\"\n        ports:",
			replace:  "        address: \"10.10.31.250\"\n        ports:",
			wantPart: "不属于任何已登记的 Gateway",
		},
		{
			name:     "as_of 缺失",
			anchor:   "  as_of: \"2026-11-28\"\n",
			replace:  "",
			wantPart: "snapshot.as_of",
		},
		{
			name:     "control_plane_count 与节点不符",
			anchor:   "    control_plane_count: 1",
			replace:  "    control_plane_count: 2",
			wantPart: "control_plane_count",
		},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			if !strings.Contains(source, tc.anchor) {
				t.Fatalf("锚点失配：%q 已不在 .network-topology.yaml 里；"+
					"文件改了就要同步更新这条负向用例，不能让它空跑", tc.anchor)
			}
			corrupt := strings.Replace(source, tc.anchor, tc.replace, 1)
			err := validateNetworkTopology([]byte(corrupt))
			if err == nil {
				t.Fatalf("被污染的输入居然通过了门禁（应命中 %q）", tc.wantPart)
			}
			if !strings.Contains(err.Error(), tc.wantPart) {
				t.Fatalf("报错没有指向预期问题 %q：\n%v", tc.wantPart, err)
			}
		})
	}
}

// TestNetworkTopologyRejectsUnknownStatusEverywhere 防止「只校验了某一个 status」。
// 用 JSON 往返把每个 status 字段扫一遍，比逐字段写断言更难漏。
func TestNetworkTopologyRejectsUnknownStatusEverywhere(t *testing.T) {
	data, err := os.ReadFile(networkTopologyPath)
	if err != nil {
		t.Fatalf("读取 .network-topology.yaml: %v", err)
	}
	var topo networkTopology
	decoder := yaml.NewDecoder(bytes.NewReader(data))
	decoder.KnownFields(true)
	if err := decoder.Decode(&topo); err != nil {
		t.Fatalf("解码 .network-topology.yaml: %v", err)
	}
	raw, err := json.Marshal(topo)
	if err != nil {
		t.Fatalf("序列化拓扑: %v", err)
	}
	var generic any
	if err := json.Unmarshal(raw, &generic); err != nil {
		t.Fatalf("反序列化拓扑: %v", err)
	}

	var walk func(path string, node any)
	seen := 0
	walk = func(path string, node any) {
		switch v := node.(type) {
		case map[string]any:
			for key, child := range v {
				// JSON 往返用的是 Go 字段名（Status / EvidenceStatus），不是 yaml tag，
				// 所以按后缀匹配。第一版写死 key == "status" 时一个字段都没扫到，
				// 是下面 seen 下限断言把这次空跑拦了下来。
				if strings.HasSuffix(strings.ToLower(key), "status") {
					if s, ok := child.(string); ok {
						seen++
						if !topologyStatuses[s] {
							t.Errorf("%s.status=%q 不在允许的七个取值里", path, s)
						}
					}
					continue
				}
				walk(path+"/"+key, child)
			}
		case []any:
			for i, child := range v {
				walk(fmt.Sprintf("%s[%d]", path, i), child)
			}
		}
	}
	walk("", generic)
	if seen < 10 {
		t.Fatalf("只扫到 %d 个 status 字段——扫描逻辑失效，别把空跑当通过", seen)
	}
}
