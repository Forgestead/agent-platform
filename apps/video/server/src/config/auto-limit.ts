import type { AutoLimitDeps } from '@forgestead/agent-core/auto/limits.ts';
import { eq } from 'drizzle-orm';

import type { VideoDatabase } from '../db/open.ts';
import { setting } from '../db/schema.ts';

const KEY = 'auto.limits';

/** 자동 진행 한도를 두는 자리(`setting` 표). */
export function autoLimitSetting(db: VideoDatabase['db']): Pick<AutoLimitDeps, 'read' | 'write'> {
  return {
    read: () => db.select().from(setting).where(eq(setting.key, KEY)).get()?.value ?? null,
    write: (value) => {
      db.insert(setting).values({ key: KEY, value }).onConflictDoUpdate({ target: setting.key, set: { value } }).run();
    },
  };
}
