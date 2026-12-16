import type { Achievement, Goal } from "./types";
import { uid } from "./utils";

/**
 * Mês de referência de uma meta (ex.: "2026-11" = Novembro/2026).
 *
 * Regra padrão (automática): o mês sai do prazo (`dueDate`); se a meta não
 * tem prazo, usa o início (`startDate`); depois a conclusão; por fim a
 * criação. Assim toda meta sempre pertence a um mês, mesmo as "sem prazo".
 *
 * O usuário pode fixar um mês diferente no formulário. Esse ajuste é gravado
 * em `goal_achievements` com a chave `meta-mes:<goalId>:<YYYY-MM>` (mesma
 * estratégia do Foco de hoje / dias do hábito): sincroniza com o Supabase
 * sem alterar o schema e não aparece nas conquistas.
 */

const PREFIX = "meta-mes:";

export const MONTH_NAMES = [
  "Janeiro", "Fevereiro", "Março", "Abril", "Maio", "Junho",
  "Julho", "Agosto", "Setembro", "Outubro", "Novembro", "Dezembro",
];

export const MONTH_SHORT = [
  "Jan", "Fev", "Mar", "Abr", "Mai", "Jun",
  "Jul", "Ago", "Set", "Out", "Nov", "Dez",
];

const MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])$/;

export function isValidMonthKey(value: string | null | undefined): value is string {
  return Boolean(value && MONTH_RE.test(value));
}

export function isGoalMonthKey(key: string): boolean {
  return key.startsWith(PREFIX);
}

export function decodeGoalMonths(achievements: Achievement[]): Map<string, string> {
  const map = new Map<string, string>();
  achievements.forEach((a) => {
    if (!isGoalMonthKey(a.key)) return;
    const rest = a.key.slice(PREFIX.length);
    const sep = rest.lastIndexOf(":");
    if (sep <= 0) return;
    const goalId = rest.slice(0, sep);
    const month = rest.slice(sep + 1);
    if (goalId && isValidMonthKey(month)) map.set(goalId, month);
  });
  return map;
}

export function encodeGoalMonth(goalId: string, month: string): Achievement {
  return {
    id: uid(),
    userId: "",
    key: `${PREFIX}${goalId}:${month}`,
    tier: 0,
    unlockedAt: new Date().toISOString(),
  };
}

/** Mês derivado automaticamente das datas da meta. */
export function derivedGoalMonth(goal: Pick<Goal, "dueDate" | "startDate" | "completedAt" | "createdAt">): string {
  const raw = goal.dueDate || goal.startDate || goal.completedAt || goal.createdAt;
  const value = (raw ?? "").slice(0, 7);
  if (isValidMonthKey(value)) return value;
  const now = new Date();
  return `${now.getFullYear()}-${`${now.getMonth() + 1}`.padStart(2, "0")}`;
}

/** Mês efetivo: ajuste manual do usuário ou o derivado. */
export function effectiveGoalMonth(
  goal: Pick<Goal, "id" | "dueDate" | "startDate" | "completedAt" | "createdAt">,
  overrides: Map<string, string>,
): string {
  return overrides.get(goal.id) ?? derivedGoalMonth(goal);
}

/** "2026-11" → "Novembro" */
export function monthName(month: string): string {
  const m = Number(month.slice(5, 7));
  return MONTH_NAMES[(m - 1 + 12) % 12] ?? month;
}

/** "2026-11" → "Nov" */
export function monthShort(month: string): string {
  const m = Number(month.slice(5, 7));
  return MONTH_SHORT[(m - 1 + 12) % 12] ?? month;
}

export function monthYear(month: string): string {
  return month.slice(0, 4);
}

/** "2026-11" → "Novembro de 2026" */
export function monthTitle(month: string): string {
  return `${monthName(month)} de ${monthYear(month)}`;
}

/** "2026-11" → "Nov 2026" (selo curto em cards) */
export function monthBadge(month: string): string {
  return `${monthShort(month)} ${monthYear(month)}`;
}

/** As 12 chaves de mês de um ano: ["2026-01", … , "2026-12"]. */
export function monthsOfYear(year: number): string[] {
  return Array.from({ length: 12 }, (_, i) => `${year}-${`${i + 1}`.padStart(2, "0")}`);
}

export function currentMonthKey(today: Date = new Date()): string {
  return `${today.getFullYear()}-${`${today.getMonth() + 1}`.padStart(2, "0")}`;
}

/* ── Datas da meta são só mês ─────────────────────────────
 * No banco `start_date` / `due_date` continuam sendo datas, mas o
 * formulário trabalha apenas com o mês: o início vira o dia 1º e o prazo
 * vira o último dia do mês — assim prazos, atrasos e recorrência seguem
 * funcionando sem pedir dia ao usuário.
 */

/** "2026-11" → "2026-11-01" (início do mês). */
export function startOfMonthDate(month: string): string {
  return `${month}-01`;
}

/** "2026-02" → "2026-02-28" (último dia do mês). */
export function endOfMonthDate(month: string): string {
  const [y, m] = month.split("-").map(Number);
  if (!y || !m) return `${month}-01`;
  const last = new Date(y, m, 0).getDate();
  return `${month}-${String(last).padStart(2, "0")}`;
}

/** "2026-11-30" → "2026-11" (vazio se não houver data). */
export function dateToMonth(date: string | null | undefined): string {
  return date ? date.slice(0, 7) : "";
}
