import { useState } from 'react';
import { SkillEditorSheet, emptySkillDraft } from './vendor/apps/desktop/src/components/settings/SkillEditorSheet';
import { McpEditorSheet, emptyMcpDraft } from './vendor/apps/desktop/src/components/extensions/McpEditorSheet';
import { SubagentEditorSheet, emptySubagentDraft } from './vendor/apps/desktop/src/components/settings/SubagentEditorSheet';
const close = () => { location.hash = 'home'; };
const blocked = () => alert('原版页面对照：此操作尚未连接新后端。');
export function SkillEditor() {
  const [draft, setDraft] = useState(emptySkillDraft);
  return <SkillEditorSheet draft={draft} setDraft={setDraft} editing={null} saving={false} level="global" onClose={close} onSave={blocked}/>;
}
export function McpEditor() {
  const [draft, setDraft] = useState(emptyMcpDraft);
  return <McpEditorSheet draft={draft} setDraft={setDraft} editing={null} saving={false} testing={false} projects={[]} onClose={close} onSave={blocked} onTest={blocked} managementLevel="global"/>;
}
export function SubagentEditor() {
  const [draft, setDraft] = useState(emptySubagentDraft);
  return <SubagentEditorSheet draft={draft} setDraft={setDraft} editing={null} saving={false} onClose={close} onSave={blocked}/>;
}
