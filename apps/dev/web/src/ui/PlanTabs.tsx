import { appUrl } from '@forgestead/contract/base.ts';

/** 「계획」 탭 안의 두 화면. 주소가 따로라 알림과 옛 링크(`/research#r=…`)가 그대로 열린다. */
const TABS = [
  { id: 'plan', label: '목표', href: '/plan' },
  { id: 'research', label: '조사', href: '/research' },
] as const;

export function PlanTabs({ active }: { readonly active: (typeof TABS)[number]['id'] }) {
  return (
    <nav className="subtabs" aria-label="계획">
      {TABS.map((t) => (
        <a
          key={t.id}
          className={`tab ${t.id === active ? 'sel' : ''}`}
          href={appUrl(t.href)}
          aria-current={t.id === active ? 'page' : undefined}
        >
          {t.label}
        </a>
      ))}
    </nav>
  );
}
