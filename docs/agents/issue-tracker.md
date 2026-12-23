# Issue tracker：工程任务中心

`/to-tickets`、`/triage`、`/to-spec` 和交接流程只读取[任务中心](../../plan/TODO.md)的状态，更新按[任务契约](../../plan/README.md)。不在 GitHub、GitLab 或 `.scratch/` 创建平行工单。先按 ID 查重，未批准事项只做研究，不自动立项。

复杂方案放在 `plan/active/<ID>/plan.md`，记录目标、边界、证据、设计、风险与验收。关联任务只引 ID；依赖先确认，不自动升级待审项。验收记录逐项列出命令、结果和未验证范围，外部操作须另获授权。旧 spec、issue 和完成自检只作历史证据。
