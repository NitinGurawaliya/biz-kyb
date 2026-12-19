// Signal registry (owner: orchestrator). Builders' signal functions are registered here after the tester passes.
import type { SignalFn } from '@/lib/types';
import { ENTITY_SIGNALS } from '@/lib/signals/entity';
import { ALIVE_SIGNALS } from '@/lib/signals/alive';
import { CLAIMS_SIGNALS } from '@/lib/signals/claims';
import { B1, B2, B3, B4, B5 } from '@/lib/signals/business';
import { R1, R2, R3 } from '@/lib/signals/reputation';
import { TAKEOVER_SIGNALS } from '@/lib/signals/takeover';
import { INDUSTRY_SIGNALS } from '@/lib/signals/industry';
import { N1, N2, N3 } from '@/lib/signals/network';
import { SANCTIONS_SIGNALS } from '@/lib/signals/sanctions';

/** Ordered list of signal functions run by the pipeline. */
export const SIGNALS: { id: string; fn: SignalFn }[] = [
  ...ENTITY_SIGNALS,
  ...ALIVE_SIGNALS,
  ...TAKEOVER_SIGNALS,
  ...CLAIMS_SIGNALS,
  ...Object.entries({ B1, B2, B3, B4, B5 }).map(([id, fn]) => ({ id, fn })),
  ...INDUSTRY_SIGNALS,
  ...Object.entries({ R1, R2, R3 }).map(([id, fn]) => ({ id, fn })),
  ...SANCTIONS_SIGNALS,
  ...Object.entries({ N1, N2, N3 }).map(([id, fn]) => ({ id, fn })),
];
