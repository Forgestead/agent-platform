import AGENT_ANALYSIS from './template/agent-analysis.template' with { type: 'text' };
import AGENT_EXPERIMENT from './template/agent-experiment.template' with { type: 'text' };
import AGENT_LITERATURE from './template/agent-literature.template' with { type: 'text' };
import AGENT_MANAGER from './template/agent-manager.template' with { type: 'text' };
import AGENT_RESEARCHER from './template/agent-researcher.template' with { type: 'text' };
import AGENT_VERIFIER from './template/agent-verifier.template' with { type: 'text' };
import AGENT_WRITER from './template/agent-writer.template' with { type: 'text' };
import CHECK_RULES from './template/checkRules.py.template' with { type: 'text' };
import CLAUDE_SECTION from './template/claude-section.template' with { type: 'text' };
import GOVERNANCE_PY from './template/governance.py.template' with { type: 'text' };
import HOOK from './template/hook.template' with { type: 'text' };
import HOOKS_ATTRIBUTES from './template/hooks-attributes.template' with { type: 'text' };
import INSTALL_HOOKS from './template/installHooks.py.template' with { type: 'text' };
import RULES from './template/rules.template' with { type: 'text' };
import RULES_RETIRED from './template/rules-retired.template' with { type: 'text' };
import TEST_CHECK_RULES from './template/testCheckRules.py.template' with { type: 'text' };

export { CLAUDE_SECTION };

/** git 훅 셋(같은 내용이고 자기 이름으로 갈래를 정한다). 실행 권한이 있어야 한다. */
export const HOOK_FILES = ['.githooks/pre-commit', '.githooks/pre-merge-commit', '.githooks/pre-push'] as const;

/** 연구마다 같은 파일(역할 지침, 규칙, 훅과 검사). */
export const FIXED_FILES: Readonly<Record<string, string>> = {
  'governance/rules.md': RULES,
  'governance/rules-retired.md': RULES_RETIRED,
  'governance/agents/manager.md': AGENT_MANAGER,
  'governance/agents/researcher.md': AGENT_RESEARCHER,
  'governance/agents/literature.md': AGENT_LITERATURE,
  'governance/agents/experiment.md': AGENT_EXPERIMENT,
  'governance/agents/analysis.md': AGENT_ANALYSIS,
  'governance/agents/writer.md': AGENT_WRITER,
  'governance/agents/verifier.md': AGENT_VERIFIER,
  'tools/governance/governance.py': GOVERNANCE_PY,
  'tools/governance/checkRules.py': CHECK_RULES,
  'tools/governance/installHooks.py': INSTALL_HOOKS,
  'tools/governance/testCheckRules.py': TEST_CHECK_RULES,
  // Windows 에서 받은 훅이 CRLF 로 바뀌면 sh 가 읽지 못한다
  '.githooks/.gitattributes': HOOKS_ATTRIBUTES,
  ...Object.fromEntries(HOOK_FILES.map((f) => [f, HOOK])),
};
