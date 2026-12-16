"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import type {
  Achievement,
  AppState,
  Category,
  Dream,
  Goal,
  Habit,
  HabitLog,
  ProgressEntry,
  Settings,
  Step,
} from "@/lib/types";
import { EMPTY_STATE } from "@/lib/types";
import { buildSeedState } from "@/lib/seed";
import {
  clearLocalState,
  getInitialState,
  hasSeeded,
  markSeeded,
  saveLocalState,
} from "./storage";
import { SUPABASE_URL, cloudBackend, getSupabase } from "./backend";
import { computeProgress } from "@/lib/progress";
import { evaluateAchievements } from "@/lib/achievements";
import { parseISODate, toISODate, uid } from "@/lib/utils";
import { decodeFocusItem, encodeFocusItem, isFocusKey, type FocusItem } from "@/lib/focus";
import { encodeHabitDays, isHabitDaysKey } from "@/lib/habit-days";
import { decodeGoalMonths, encodeGoalMonth, isGoalMonthKey } from "@/lib/goal-month";

export type Mode = "local" | "cloud";

export interface StoreContextValue {
  state: AppState;
  ready: boolean;
  mode: Mode;
  user: { id: string; email: string | null } | null;
  saving: boolean;
  /* metas */
  addGoal: (input: Partial<Goal> & { title: string }) => Goal;
  updateGoal: (id: string, patch: Partial<Goal>) => void;
  deleteGoal: (id: string) => void;
  /* etapas */
  addStep: (goalId: string, title: string) => void;
  toggleStep: (stepId: string) => void;
  updateStep: (stepId: string, patch: Partial<Step>) => void;
  deleteStep: (stepId: string) => void;
  /* progresso */
  addProgress: (
    goalId: string,
    value: number,
    note?: string,
    date?: string,
  ) => void;
  deleteProgress: (id: string) => void;
  /* categorias */
  addCategory: (input: Partial<Category> & { name: string }) => Category;
  updateCategory: (id: string, patch: Partial<Category>) => void;
  deleteCategory: (id: string) => void;
  /* hábitos */
  addHabit: (input: Partial<Habit> & { title: string }) => Habit;
  updateHabit: (id: string, patch: Partial<Habit>) => void;
  deleteHabit: (id: string) => void;
  toggleHabitDay: (habitId: string, date: string) => void;
  /* sonhos */
  addDream: (input: Partial<Dream> & { title: string }) => Dream;
  updateDream: (id: string, patch: Partial<Dream>) => void;
  deleteDream: (id: string) => void;
  /* configurações */
  updateSettings: (patch: Partial<Settings>) => void;
  /* foco de hoje */
  saveFocusItems: (items: FocusItem[]) => void;
  /* dias da semana de um hábito (vazio = qualquer dia) */
  saveHabitDays: (habitId: string, days: number[]) => void;
  /* mês de referência de uma meta (null = volta ao automático pelo prazo/início) */
  saveGoalMonth: (goalId: string, month: string | null) => void;
  /* metas recorrentes: renova o período automaticamente */
  rolloverRecurringGoals: () => string[];
  /* dados */
  resetDemo: () => void;
  clearAll: () => void;
  exportJson: () => string;
  importJson: (raw: string) => boolean;
  /* autenticação */
  signInWithGoogle: () => Promise<{ ok: boolean; message: string }>;
  signInWithPassword: (
    email: string,
    password: string,
    remember?: boolean,
  ) => Promise<{ ok: boolean; message: string }>;
  signUp: (
    email: string,
    password: string,
    name?: string,
  ) => Promise<{ ok: boolean; message: string }>;
  resetPassword: (email: string) => Promise<{ ok: boolean; message: string }>;
  updatePassword: (password: string) => Promise<{ ok: boolean; message: string }>;
  signOut: () => Promise<void>;
}

const StoreContext = createContext<StoreContextValue | null>(null);

const nowIso = () => new Date().toISOString();

/**
 * Meta que bate 100% (etapas e/ou métrica) vira concluída sozinha.
 * Vale para qualquer ação que mexa no progresso e para o estado carregado.
 */
function autoCompleteGoal(goal: Goal, steps: Step[]): Goal {
  if (goal.status === "concluida") return goal;
  if (computeProgress(goal, steps).total < 100 - 1e-6) return goal;
  const now = nowIso();
  return { ...goal, status: "concluida", completedAt: now, updatedAt: now };
}

/** Aplica `autoCompleteGoal` em todas as metas (usado ao carregar/importar). */
function completeReachedGoals(state: AppState): AppState {
  const stepsByGoal = new Map<string, Step[]>();
  state.steps.forEach((step) => {
    const list = stepsByGoal.get(step.goalId);
    if (list) list.push(step);
    else stepsByGoal.set(step.goalId, [step]);
  });
  let changed = false;
  const goals = state.goals.map((goal) => {
    const next = autoCompleteGoal(goal, stepsByGoal.get(goal.id) ?? []);
    if (next !== goal) changed = true;
    return next;
  });
  return changed ? { ...state, goals } : state;
}

/**
 * Chave usada pelo supabase-js no localStorage.
 * Usada para descartar a sessão quando o usuário não marca "Manter conectado".
 */
function clearPersistedSession() {
  try {
    const ref = new URL(SUPABASE_URL).hostname.split(".")[0];
    window.localStorage.removeItem(`sb-${ref}-auth-token`);
    window.localStorage.removeItem(`sb-${ref}-auth-token-code-verifier`);
  } catch {
    /* ignore */
  }
}

/** Estado de demonstração já apontando para o usuário logado. */
function seededFor(userId: string): AppState {
  const seeded = buildSeedState();
  return {
    ...seeded,
    settings: { ...seeded.settings, userId },
  };
}

export function DataProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<AppState>(EMPTY_STATE);
  const [ready, setReady] = useState(false);
  const [mode, setMode] = useState<Mode>("local");
  const [user, setUser] = useState<{ id: string; email: string | null } | null>(null);
  const [saving, setSaving] = useState(false);

  const prevRef = useRef<AppState>(EMPTY_STATE);
  const hydratedRef = useRef(false);

  /* ── Bootstrap ─────────────────────────────────────── */
  useEffect(() => {
    let cancelled = false;
    (async () => {
      const local = getInitialState();
      const supabase = getSupabase();
      const sessionRes = supabase ? await supabase.auth.getSession() : null;
      const session = sessionRes?.data?.session ?? null;

      if (session && supabase) {
        try {
          const cloud = await cloudBackend.load(session.user.id);
          const isEmpty =
            cloud.goals.length === 0 && cloud.categories.length === 0;
          const initial = completeReachedGoals(isEmpty ? seededFor(session.user.id) : cloud);
          if (cancelled) return;
          // vazio = primeira entrada: prev fica vazio para o efeito subir tudo
          prevRef.current = isEmpty ? EMPTY_STATE : cloud;
          setState(initial);
          setMode("cloud");
          setUser({ id: session.user.id, email: session.user.email ?? null });
        } catch (error) {
          console.error("[smkpi] falha ao carregar do Supabase", error);
          if (cancelled) return;
          prevRef.current = local;
          setState(completeReachedGoals(local));
          setMode("local");
        }
      } else {
        if (cancelled) return;
        prevRef.current = local;
        setState(completeReachedGoals(local));
        setMode("local");
        if (!hasSeeded()) {
          markSeeded();
        }
      }
      hydratedRef.current = true;
      setReady(true);
    })();

    return () => {
      cancelled = true;
    };
  }, []);

  /* ── Persistência ──────────────────────────────────── */
  useEffect(() => {
    if (!ready || !hydratedRef.current) return;
    if (mode === "local") {
      saveLocalState(state);
      return;
    }
    if (!user) return;
    setSaving(true);
    const timer = window.setTimeout(async () => {
      try {
        await cloudBackend.save(user.id, state, prevRef.current);
        prevRef.current = state;
      } catch (error) {
        console.error("[smkpi] falha ao sincronizar", error);
      } finally {
        setSaving(false);
      }
    }, 350);
    return () => window.clearTimeout(timer);
  }, [state, ready, mode, user]);

  /* ── Renovação automática de metas recorrentes ─────── */
  const rolledRef = useRef(false);
  useEffect(() => {
    if (!ready || rolledRef.current) return;
    rolledRef.current = true;
    rolloverRecurringGoals();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready]);

  /* ── Sincronização entre abas (modo local) ─────────── */
  useEffect(() => {
    if (mode !== "local" || !ready) return;
    const onStorage = (event: StorageEvent) => {
      if (event.key !== "smkpi:state:v1" || !event.newValue) return;
      try {
        const incoming = JSON.parse(event.newValue) as AppState;
        if (!incoming?.goals) return;
        prevRef.current = incoming;
        setState(completeReachedGoals(incoming));
      } catch {
        /* ignora payload inválido */
      }
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, [mode, ready]);

  /* ── Conquistas automáticas ────────────────────────── */
  useEffect(() => {
    if (!ready) return;
    const progressByGoal: Record<string, number> = {};
    state.goals.forEach((goal) => {
      const steps = state.steps.filter((s) => s.goalId === goal.id);
      progressByGoal[goal.id] = computeProgress(goal, steps).total;
    });
    const evaluated = evaluateAchievements(state, progressByGoal);
    const missing = evaluated.filter(
      (a) => a.current >= a.target && !state.achievements.some((x) => x.key === a.def.key),
    );
    if (!missing.length) return;
    const records: Achievement[] = missing.map((a) => ({
      id: uid(),
      userId: state.settings.userId,
      key: a.def.key,
      tier: a.def.tier,
      unlockedAt: nowIso(),
    }));
    setState((prev) => ({ ...prev, achievements: [...prev.achievements, ...records] }));
  }, [state, ready]);

  /* ── Tema ──────────────────────────────────────────── */
  useEffect(() => {
    if (!ready) return;
    const theme = state.settings.theme;
    const root = document.documentElement;
    const prefersDark =
      typeof window !== "undefined" &&
      window.matchMedia("(prefers-color-scheme: dark)").matches;
    const resolved = theme === "system" ? (prefersDark ? "dark" : "light") : theme;
    root.dataset.theme = resolved;
  }, [state.settings.theme, ready]);

  /* ── Ações ─────────────────────────────────────────── */
  const patch = useCallback((fn: (prev: AppState) => AppState) => setState(fn), []);

  const addGoal: StoreContextValue["addGoal"] = useCallback(
    (input) => {
      const id = input.id ?? uid();
      const goal: Goal = {
        id,
        userId: state.settings.userId,
        title: input.title.trim(),
        description: input.description ?? "",
        categoryId: input.categoryId ?? state.categories[0]?.id ?? "",
        scope: input.scope ?? "neutro",
        priority: input.priority ?? "media",
        status: input.status ?? "ativa",
        cadence: input.cadence ?? "sem-prazo",
        startDate: input.startDate ?? null,
        dueDate: input.dueDate ?? null,
        parentGoalId: input.parentGoalId ?? null,
        metricStart: input.metricStart ?? null,
        metricCurrent: input.metricCurrent ?? null,
        metricTarget: input.metricTarget ?? null,
        metricUnit: input.metricUnit ?? "",
        metricDirection: input.metricDirection ?? "increase",
        icon: input.icon ?? "target",
        cover: input.cover ?? null,
        notes: input.notes ?? "",
        createdAt: nowIso(),
        updatedAt: nowIso(),
        completedAt: null,
      };
      const ready = autoCompleteGoal(goal, []);
      patch((prev) => ({ ...prev, goals: [ready, ...prev.goals] }));
      return ready;
    },
    [patch, state.settings.userId, state.categories],
  );

  const updateGoal: StoreContextValue["updateGoal"] = useCallback(
    (id, patchData) => {
      patch((prev) => ({
        ...prev,
        goals: prev.goals.map((g) => {
          if (g.id !== id) return g;
          const merged = { ...g, ...patchData, updatedAt: nowIso() };
          // reabrir explicitamente não deve reconcluir sozinho
          if (patchData.status === "ativa") return merged;
          return autoCompleteGoal(
            merged,
            prev.steps.filter((s) => s.goalId === id),
          );
        }),
      }));
    },
    [patch],
  );

  const deleteGoal: StoreContextValue["deleteGoal"] = useCallback(
    (id) => {
      patch((prev) => ({
        ...prev,
        goals: prev.goals.filter((g) => g.id !== id),
        steps: prev.steps.filter((s) => s.goalId !== id),
        progress: prev.progress.filter((p) => p.goalId !== id),
        habits: prev.habits.map((h) => (h.goalId === id ? { ...h, goalId: null } : h)),
        dreams: prev.dreams.map((dr) => (dr.goalId === id ? { ...dr, goalId: null } : dr)),
        achievements: prev.achievements.filter(
          (a) => !(isGoalMonthKey(a.key) && a.key.startsWith(`meta-mes:${id}:`)),
        ),
      }));
    },
    [patch],
  );

  const addStep: StoreContextValue["addStep"] = useCallback(
    (goalId, title) => {
      const clean = title.trim();
      if (!clean) return;
      patch((prev) => {
        const position = prev.steps.filter((s) => s.goalId === goalId).length;
        const step: Step = {
          id: uid(),
          userId: prev.settings.userId,
          goalId,
          title: clean,
          done: false,
          doneAt: null,
          position,
          createdAt: nowIso(),
        };
        return { ...prev, steps: [...prev.steps, step] };
      });
    },
    [patch],
  );

  const toggleStep: StoreContextValue["toggleStep"] = useCallback(
    (stepId) => {
      patch((prev) => {
        const steps = prev.steps.map((s) =>
          s.id === stepId
            ? { ...s, done: !s.done, doneAt: !s.done ? nowIso().slice(0, 10) : null }
            : s,
        );
        const target = steps.find((s) => s.id === stepId);
        const goals = target
          ? prev.goals.map((g) =>
              g.id === target.goalId
                ? autoCompleteGoal(
                    g,
                    steps.filter((s) => s.goalId === g.id),
                  )
                : g,
            )
          : prev.goals;
        return { ...prev, steps, goals };
      });
    },
    [patch],
  );

  const updateStep: StoreContextValue["updateStep"] = useCallback(
    (stepId, patchData) => {
      patch((prev) => {
        const steps = prev.steps.map((s) => (s.id === stepId ? { ...s, ...patchData } : s));
        const target = steps.find((s) => s.id === stepId);
        const goals = target
          ? prev.goals.map((g) =>
              g.id === target.goalId
                ? autoCompleteGoal(
                    g,
                    steps.filter((s) => s.goalId === g.id),
                  )
                : g,
            )
          : prev.goals;
        return { ...prev, steps, goals };
      });
    },
    [patch],
  );

  const deleteStep: StoreContextValue["deleteStep"] = useCallback(
    (stepId) => {
      patch((prev) => {
        const removed = prev.steps.find((s) => s.id === stepId);
        const steps = prev.steps.filter((s) => s.id !== stepId);
        const goals = removed
          ? prev.goals.map((g) =>
              g.id === removed.goalId
                ? autoCompleteGoal(
                    g,
                    steps.filter((s) => s.goalId === g.id),
                  )
                : g,
            )
          : prev.goals;
        return { ...prev, steps, goals };
      });
    },
    [patch],
  );

  const addProgress: StoreContextValue["addProgress"] = useCallback(
    (goalId, value, note = "", date) => {
      patch((prev) => {
        const entry: ProgressEntry = {
          id: uid(),
          userId: prev.settings.userId,
          goalId,
          loggedAt: date ?? new Date().toISOString().slice(0, 10),
          value,
          note,
          createdAt: nowIso(),
        };
        const goals = prev.goals.map((g) => {
          if (g.id !== goalId) return g;
          const updated: Goal = { ...g, metricCurrent: value, updatedAt: nowIso() };
          // métrica + etapas: só conclui quando o progresso combinado chega a 100%
          return autoCompleteGoal(
            updated,
            prev.steps.filter((s) => s.goalId === goalId),
          );
        });
        return { ...prev, progress: [...prev.progress, entry], goals };
      });
    },
    [patch],
  );

  const deleteProgress: StoreContextValue["deleteProgress"] = useCallback(
    (id) => {
      patch((prev) => ({
        ...prev,
        progress: prev.progress.filter((p) => p.id !== id),
      }));
    },
    [patch],
  );

  const addCategory: StoreContextValue["addCategory"] = useCallback(
    (input) => {
      const id = input.id ?? uid();
      const category: Category = {
        id,
        userId: state.settings.userId,
        name: input.name.trim(),
        slug: input.slug ?? input.name.toLowerCase().replace(/\s+/g, "-"),
        color: input.color ?? "#4F46E5",
        icon: input.icon ?? "target",
        scope: input.scope ?? "neutro",
        isCustom: input.isCustom ?? true,
        createdAt: nowIso(),
      };
      patch((prev) => ({ ...prev, categories: [...prev.categories, category] }));
      return category;
    },
    [patch, state.settings.userId],
  );

  const updateCategory: StoreContextValue["updateCategory"] = useCallback(
    (id, patchData) => {
      patch((prev) => ({
        ...prev,
        categories: prev.categories.map((c) => (c.id === id ? { ...c, ...patchData } : c)),
      }));
    },
    [patch],
  );

  const deleteCategory: StoreContextValue["deleteCategory"] = useCallback(
    (id) => {
      patch((prev) => ({
        ...prev,
        categories: prev.categories.filter((c) => c.id !== id),
        goals: prev.goals.map((g) =>
          g.categoryId === id ? { ...g, categoryId: prev.categories[0]?.id ?? "" } : g,
        ),
      }));
    },
    [patch],
  );

  const addHabit: StoreContextValue["addHabit"] = useCallback(
    (input) => {
      const id = input.id ?? uid();
      const habit: Habit = {
        id,
        userId: state.settings.userId,
        goalId: input.goalId ?? null,
        title: input.title.trim(),
        icon: input.icon ?? "check",
        color: input.color ?? "#4F46E5",
        targetPerWeek: input.targetPerWeek ?? 5,
        createdAt: nowIso(),
      };
      patch((prev) => ({ ...prev, habits: [...prev.habits, habit] }));
      return habit;
    },
    [patch, state.settings.userId],
  );

  const updateHabit: StoreContextValue["updateHabit"] = useCallback(
    (id, patchData) => {
      patch((prev) => ({
        ...prev,
        habits: prev.habits.map((h) => (h.id === id ? { ...h, ...patchData } : h)),
      }));
    },
    [patch],
  );

  const deleteHabit: StoreContextValue["deleteHabit"] = useCallback(
    (id) => {
      patch((prev) => ({
        ...prev,
        habits: prev.habits.filter((h) => h.id !== id),
        habitLogs: prev.habitLogs.filter((l) => l.habitId !== id),
      }));
    },
    [patch],
  );

  const toggleHabitDay: StoreContextValue["toggleHabitDay"] = useCallback(
    (habitId, date) => {
      patch((prev) => {
        const exists = prev.habitLogs.find(
          (l) => l.habitId === habitId && l.logDate === date,
        );
        if (exists) {
          return {
            ...prev,
            habitLogs: prev.habitLogs.filter((l) => l.id !== exists.id),
          };
        }
        const log: HabitLog = {
          id: uid(),
          userId: prev.settings.userId,
          habitId,
          logDate: date,
          createdAt: nowIso(),
        };
        return { ...prev, habitLogs: [...prev.habitLogs, log] };
      });
    },
    [patch],
  );

  const addDream: StoreContextValue["addDream"] = useCallback(
    (input) => {
      const id = input.id ?? uid();
      const dream: Dream = {
        id,
        userId: state.settings.userId,
        title: input.title.trim(),
        description: input.description ?? "",
        imageUrl: input.imageUrl ?? null,
        estimatedValue: input.estimatedValue ?? null,
        desiredDate: input.desiredDate ?? null,
        status: input.status ?? "sonho",
        goalId: input.goalId ?? null,
        createdAt: nowIso(),
      };
      patch((prev) => ({ ...prev, dreams: [dream, ...prev.dreams] }));
      return dream;
    },
    [patch, state.settings.userId],
  );

  const updateDream: StoreContextValue["updateDream"] = useCallback(
    (id, patchData) => {
      patch((prev) => ({
        ...prev,
        dreams: prev.dreams.map((d) => (d.id === id ? { ...d, ...patchData } : d)),
      }));
    },
    [patch],
  );

  const deleteDream: StoreContextValue["deleteDream"] = useCallback(
    (id) => {
      patch((prev) => ({ ...prev, dreams: prev.dreams.filter((d) => d.id !== id) }));
    },
    [patch],
  );

  /** Renova metas recorrentes (semanal/mensal/anual) cujo período já venceu. */
  const saveHabitDays: StoreContextValue["saveHabitDays"] = useCallback(
    (habitId, days) => {
      patch((prev) => {
        const kept = prev.achievements.filter(
          (a) => !(isHabitDaysKey(a.key) && a.key.includes(`:${habitId}:`)),
        );
        const record = days.length
          ? [{ ...encodeHabitDays(habitId, days), userId: prev.settings.userId }]
          : [];
        return { ...prev, achievements: [...kept, ...record] };
      });
    },
    [patch],
  );

  const saveGoalMonth: StoreContextValue["saveGoalMonth"] = useCallback(
    (goalId, month) => {
      patch((prev) => {
        const prefix = `meta-mes:${goalId}:`;
        const kept = prev.achievements.filter(
          (a) => !(isGoalMonthKey(a.key) && a.key.startsWith(prefix)),
        );
        const record = month
          ? [{ ...encodeGoalMonth(goalId, month), userId: prev.settings.userId }]
          : [];
        return { ...prev, achievements: [...kept, ...record] };
      });
    },
    [patch],
  );

  const rolloverRecurringGoals: StoreContextValue["rolloverRecurringGoals"] = useCallback(() => {
    const today = new Date();
    const todayIso = toISODate(today);
    const created: string[] = [];

    setState((prev) => {
      const nextGoals: Goal[] = [];
      const newSteps: Step[] = [];

      const periodEnd = (goal: Goal, from: Date): { start: string; end: string } => {
        const start = new Date(from);
        if (goal.cadence === "semanal") {
          const end = new Date(start);
          end.setDate(end.getDate() + 6);
          return { start: toISODate(start), end: toISODate(end) };
        }
        if (goal.cadence === "anual") {
          const end = new Date(start.getFullYear() + 1, start.getMonth(), start.getDate() - 1);
          return { start: toISODate(start), end: toISODate(end) };
        }
        // mensal
        const end = new Date(start.getFullYear(), start.getMonth() + 1, 0);
        return { start: toISODate(start), end: toISODate(end) };
      };

      const closeOld = (goal: Goal): Goal => {
        const pct = computeProgress(goal, prev.steps.filter((x) => x.goalId === goal.id)).total;
        return {
          ...goal,
          status: pct >= 100 ? "concluida" : "pausada",
          completedAt: pct >= 100 ? nowIso() : goal.completedAt,
          notes: `${goal.notes}${goal.notes ? "\n\n" : ""}[Período encerrado em ${todayIso} — atingiu ${Math.round(pct)}%]`,
          updatedAt: nowIso(),
        };
      };

      for (const goal of prev.goals) {
        const isRecurring = ["semanal", "mensal", "anual"].includes(goal.cadence);
        const due = parseISODate(goal.dueDate);
        const venceu = due ? due.getTime() < today.getTime() : false;
        const jaTemSucessor = prev.goals.some(
          (g) =>
            g.id !== goal.id &&
            g.title === goal.title &&
            g.cadence === goal.cadence &&
            (parseISODate(g.dueDate)?.getTime() ?? 0) > (due?.getTime() ?? 0),
        );

        if (goal.status === "ativa" && isRecurring && venceu && !jaTemSucessor) {
          const from = due ? new Date(due.getTime() + 86_400_000) : today;
          const { start, end } = periodEnd(goal, from);
          const id = uid();
          created.push(goal.title);

          nextGoals.push(closeOld(goal));
          nextGoals.push({
            ...goal,
            id,
            startDate: start,
            dueDate: end,
            metricCurrent: goal.metricStart ?? 0,
            status: "ativa",
            completedAt: null,
            createdAt: nowIso(),
            updatedAt: nowIso(),
            notes: "",
          });

          // etapas do período anterior voltam a ficar em aberto
          prev.steps
            .filter((st) => st.goalId === goal.id)
            .sort((a, b) => a.position - b.position)
            .forEach((st, idx) => {
              newSteps.push({
                ...st,
                id: uid(),
                goalId: id,
                done: false,
                doneAt: null,
                position: idx,
                createdAt: nowIso(),
              });
            });
        }
      }

      if (!created.length) return prev;

      const touched = new Set(nextGoals.map((g) => g.id));
      const goals = [
        ...nextGoals,
        ...prev.goals.filter((g) => !touched.has(g.id)),
      ];
      return { ...prev, goals, steps: [...prev.steps, ...newSteps] };
    });

    return created;
  }, []);

  const saveFocusItems: StoreContextValue["saveFocusItems"] = useCallback(
    (items) => {
      patch((prev) => {
        // substitui apenas os itens dos dias enviados; o resto do histórico fica
        const dates = new Set(items.map((i) => i.date));
        const kept = prev.achievements.filter((a) => {
          if (!isFocusKey(a.key)) return true;
          const item = decodeFocusItem(a);
          return item ? !dates.has(item.date) : true;
        });
        const records = items.map((item) => ({
          ...encodeFocusItem({ ...item, doneAt: item.done ? (item.doneAt ?? nowIso()) : null }),
          userId: prev.settings.userId,
        }));
        return { ...prev, achievements: [...kept, ...records] };
      });
    },
    [patch],
  );

  const updateSettings: StoreContextValue["updateSettings"] = useCallback(
    (patchData) => {
      patch((prev) => ({
        ...prev,
        settings: { ...prev.settings, ...patchData, updatedAt: nowIso() },
      }));
    },
    [patch],
  );

  const resetDemo = useCallback(() => {
    const seeded = buildSeedState();
    patch(() => seeded);
  }, [patch]);

  const clearAll = useCallback(() => {
    clearLocalState();
    patch(() => ({ ...EMPTY_STATE, settings: { ...EMPTY_STATE.settings, userId: state.settings.userId } }));
  }, [patch, state.settings.userId]);

  const exportJson = useCallback(() => JSON.stringify(state, null, 2), [state]);

  const importJson = useCallback(
    (raw: string) => {
      try {
        const parsed = JSON.parse(raw) as AppState;
        if (!parsed || !Array.isArray(parsed.goals)) return false;
        patch(() => completeReachedGoals({ ...EMPTY_STATE, ...parsed }));
        return true;
      } catch {
        return false;
      }
    },
    [patch],
  );

  /* ── Autenticação ──────────────────────────────────── */
  const signInWithGoogle = useCallback<StoreContextValue["signInWithGoogle"]>(
    async () => {
      const supabase = getSupabase();
      if (!supabase) {
        return {
          ok: false,
          message: "Supabase não configurado. Defina NEXT_PUBLIC_SUPABASE_URL e NEXT_PUBLIC_SUPABASE_ANON_KEY.",
        };
      }
      const { error } = await supabase.auth.signInWithOAuth({
        provider: "google",
        options: { redirectTo: window.location.origin },
      });
      if (error) {
        return {
          ok: false,
          message:
            "O login com Google ainda não está habilitado no projeto Supabase. Ative o provedor em Authentication → Providers → Google.",
        };
      }
      return { ok: true, message: "Redirecionando para o Google…" };
    },
    [],
  );

  const signInWithPassword = useCallback<StoreContextValue["signInWithPassword"]>(
    async (email, password, remember = true) => {
      const supabase = getSupabase();
      if (!supabase) return { ok: false, message: "Supabase não configurado." };
      const { error } = await supabase.auth.signInWithPassword({ email, password });
      if (error) {
        return {
          ok: false,
          message:
            error.message === "Invalid login credentials"
              ? "E-mail ou senha incorretos."
              : error.message,
        };
      }
      // "Manter conectado" desmarcado = sessão só nesta aba (fecha o navegador e sai)
      if (!remember) clearPersistedSession();
      return { ok: true, message: "Login realizado." };
    },
    [],
  );

  const signUp = useCallback<StoreContextValue["signUp"]>(
    async (email, password, name) => {
      const supabase = getSupabase();
      if (!supabase) return { ok: false, message: "Supabase não configurado." };
      const { data, error } = await supabase.auth.signUp({
        email,
        password,
        options: {
          emailRedirectTo: window.location.origin,
          data: name ? { name } : undefined,
        },
      });
      if (error) {
        return {
          ok: false,
          message:
            error.message === "User already registered"
              ? "Já existe uma conta com este e-mail."
              : error.message,
        };
      }
      if (data.session) return { ok: true, message: "Conta criada! Você já está conectado." };
      return {
        ok: true,
        message: "Conta criada. Confirme o e-mail recebido para ativar o acesso.",
      };
    },
    [],
  );

  const resetPassword = useCallback<StoreContextValue["resetPassword"]>(
    async (email) => {
      const supabase = getSupabase();
      if (!supabase) return { ok: false, message: "Supabase não configurado." };
      const { error } = await supabase.auth.resetPasswordForEmail(email, {
        redirectTo: `${window.location.origin}/redefinir-senha`,
      });
      if (error) return { ok: false, message: error.message };
      return {
        ok: true,
        message: "Pronto! Se existir uma conta com este e-mail, o link de recuperação foi enviado.",
      };
    },
    [],
  );

  const updatePassword = useCallback<StoreContextValue["updatePassword"]>(
    async (password) => {
      const supabase = getSupabase();
      if (!supabase) return { ok: false, message: "Supabase não configurado." };
      const { error } = await supabase.auth.updateUser({ password });
      if (error) {
        return {
          ok: false,
          message:
            error.message === "New password should be different from the old password."
              ? "A nova senha deve ser diferente da atual."
              : error.message,
        };
      }
      return { ok: true, message: "Senha alterada com sucesso!" };
    },
    [],
  );

  const signOut = useCallback(async () => {
    const supabase = getSupabase();
    if (supabase) await supabase.auth.signOut();
    setUser(null);
    setMode("local");
    const local = getInitialState();
    prevRef.current = local;
    setState(completeReachedGoals(local));
  }, []);

  /* ── Sincronizar sessão (login por OAuth) ──────────── */
  useEffect(() => {
    const supabase = getSupabase();
    if (!supabase) return;
    const { data: sub } = supabase.auth.onAuthStateChange(async (event, session) => {
      if (!session) return;
      if (event === "SIGNED_IN" || event === "TOKEN_REFRESHED") {
        setUser({ id: session.user.id, email: session.user.email ?? null });
        setMode("cloud");
        try {
          const cloud = await cloudBackend.load(session.user.id);
          const isEmpty = cloud.goals.length === 0 && cloud.categories.length === 0;
          const initial = isEmpty ? seededFor(session.user.id) : cloud;
          prevRef.current = isEmpty ? EMPTY_STATE : cloud;
          setState(initial);
        } catch {
          /* mantém o estado local */
        }
      }
    });
    return () => sub.subscription.unsubscribe();
  }, []);

  const value = useMemo<StoreContextValue>(
    () => ({
      state,
      ready,
      mode,
      user,
      saving,
      addGoal,
      updateGoal,
      deleteGoal,
      addStep,
      toggleStep,
      updateStep,
      deleteStep,
      addProgress,
      deleteProgress,
      addCategory,
      updateCategory,
      deleteCategory,
      addHabit,
      updateHabit,
      deleteHabit,
      toggleHabitDay,
      addDream,
      updateDream,
      deleteDream,
      updateSettings,
      saveFocusItems,
      saveHabitDays,
      saveGoalMonth,
      rolloverRecurringGoals,
      resetDemo,
      clearAll,
      exportJson,
      importJson,
      signInWithGoogle,
      signInWithPassword,
      signUp,
      resetPassword,
      updatePassword,
      signOut,
    }),
    [
      state,
      ready,
      mode,
      user,
      saving,
      addGoal,
      updateGoal,
      deleteGoal,
      addStep,
      toggleStep,
      updateStep,
      deleteStep,
      addProgress,
      deleteProgress,
      addCategory,
      updateCategory,
      deleteCategory,
      addHabit,
      updateHabit,
      deleteHabit,
      toggleHabitDay,
      addDream,
      updateDream,
      deleteDream,
      updateSettings,
      saveFocusItems,
      saveHabitDays,
      saveGoalMonth,
      rolloverRecurringGoals,
      resetDemo,
      clearAll,
      exportJson,
      importJson,
      signInWithGoogle,
      signInWithPassword,
      signUp,
      resetPassword,
      updatePassword,
      signOut,
    ],
  );

  return <StoreContext.Provider value={value}>{children}</StoreContext.Provider>;
}

export function useStore(): StoreContextValue {
  const ctx = useContext(StoreContext);
  if (!ctx) throw new Error("useStore precisa estar dentro de <DataProvider>");
  return ctx;
}
