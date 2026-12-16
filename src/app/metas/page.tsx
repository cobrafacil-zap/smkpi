"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import {
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  LayoutGrid,
  List,
  Plus,
  Search,
  SlidersHorizontal,
} from "lucide-react";
import { Button } from "@/components/ui/Button";
import { Input, Segmented } from "@/components/ui/Field";
import { EmptyState } from "@/components/ui/EmptyState";
import { GoalCard } from "@/components/goals/GoalCard";
import { QuickGoalModal } from "@/components/goals/QuickGoalModal";
import { GoalFormModal } from "@/components/goals/GoalFormModal";
import { ProgressUpdateModal } from "@/components/goals/ProgressUpdateModal";
import { useStore } from "@/lib/data/store";
import { buildGoalViews, type GoalView } from "@/lib/selectors";
import { CADENCE_LABEL, PRIORITY_LABEL } from "@/lib/constants";
import {
  MONTH_NAMES,
  currentMonthKey,
  isValidMonthKey,
  monthTitle,
  monthsOfYear,
} from "@/lib/goal-month";
import type { GoalCadence, GoalPriority } from "@/lib/types";
import { cn } from "@/lib/utils";

type SortKey = "prazo" | "progresso" | "prioridade" | "criacao";
type StatusTab = "pendentes" | "concluidas";
type MonthFilter = string | "todas";

export default function MetasPage() {
  const { state } = useStore();

  const today = useMemo(() => new Date(), []);
  const currentMonth = currentMonthKey(today);

  const [search, setSearch] = useState("");
  const [category, setCategory] = useState<string>("todas");
  const [statusTab, setStatusTab] = useState<StatusTab>("pendentes");
  const [priority, setPriority] = useState<GoalPriority | "todas">("todas");
  const [cadence, setCadence] = useState<GoalCadence | "todas">("todas");
  const [sort, setSort] = useState<SortKey>("prazo");
  const [layout, setLayout] = useState<"grid" | "list">("grid");
  const [formOpen, setFormOpen] = useState(false);
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const [progressTarget, setProgressTarget] = useState<GoalView | null>(null);
  const [filtersOpen, setFiltersOpen] = useState(false);

  // filtro por mês: começa no mês atual; links (?mes=2026-11) abrem direto nele
  const [month, setMonth] = useState<MonthFilter>(currentMonth);
  const [year, setYear] = useState(today.getFullYear());
  const urlReady = useRef(false);

  // "?status=ativa" / "?priority=urgente" (links do dashboard) pré-filtram a lista
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const mes = params.get("mes");
    const mesValido = isValidMonthKey(mes);

    if (mesValido) {
      setMonth(mes);
      setYear(Number(mes.slice(0, 4)));
    }

    const param = params.get("status");
    if (param === "concluida") {
      setStatusTab("concluidas");
      if (!mesValido) setMonth("todas");
    } else if (param === "ativa" || param === "pausada") {
      setStatusTab("pendentes");
      if (!mesValido) setMonth("todas");
    }
    const prio = params.get("priority");
    if (prio === "urgente" || prio === "alta" || prio === "media" || prio === "baixa") {
      setPriority(prio);
      setFiltersOpen(true);
      if (!mesValido) setMonth("todas");
    }
    urlReady.current = true;
  }, []);

  // mantém o mês e a aba na URL (compartilhar/recarregar já no escolhido)
  useEffect(() => {
    if (!urlReady.current) return;
    const url = new URL(window.location.href);
    if (month === "todas") url.searchParams.delete("mes");
    else url.searchParams.set("mes", month);
    if (statusTab === "concluidas") url.searchParams.set("status", "concluida");
    else url.searchParams.delete("status");
    window.history.replaceState(null, "", url.toString());
  }, [month, statusTab]);

  const views = useMemo(() => buildGoalViews(state), [state]);

  // cartões dos 12 meses do ano exibido
  const monthCards = useMemo(
    () =>
      monthsOfYear(year).map((key, index) => {
        const list = views.filter((v) => v.month === key);
        const progress = list.length
          ? list.reduce((acc, v) => acc + v.breakdown.total, 0) / list.length
          : 0;
        const done = list.filter((v) => v.goal.status === "concluida").length;
        return {
          key,
          name: MONTH_NAMES[index],
          total: list.length,
          done,
          pending: list.length - done,
          progress,
          current: key === currentMonth,
        };
      }),
    [views, year, currentMonth],
  );

  const changeYear = (delta: number) => {
    const nextYear = year + delta;
    setYear(nextYear);
    if (month !== "todas") setMonth(`${nextYear}-${month.slice(5, 7)}`);
  };

  // escopo atual: mês escolhido + busca/categoria/prioridade/período
  const base = useMemo(() => {
    const term = search.trim().toLowerCase();
    return views.filter((v) => {
      if (month !== "todas" && v.month !== month) return false;
      if (category !== "todas" && v.goal.categoryId !== category) return false;
      if (priority !== "todas" && v.goal.priority !== priority) return false;
      if (cadence !== "todas" && v.goal.cadence !== cadence) return false;
      if (
        term &&
        !v.goal.title.toLowerCase().includes(term) &&
        !v.goal.description.toLowerCase().includes(term) &&
        !(v.category?.name ?? "").toLowerCase().includes(term)
      )
        return false;
      return true;
    });
  }, [views, search, category, priority, cadence, month]);

  const statusCounts = useMemo(() => {
    const done = base.filter((v) => v.goal.status === "concluida").length;
    return { pendentes: base.length - done, concluidas: done };
  }, [base]);

  const filtered = useMemo(() => {
    let list = base.filter((v) =>
      statusTab === "concluidas"
        ? v.goal.status === "concluida"
        : v.goal.status !== "concluida",
    );

    const priorityRank: Record<GoalPriority, number> = { urgente: 0, alta: 1, media: 2, baixa: 3 };
    list = [...list].sort((a, b) => {
      if (sort === "prazo") {
        const ad = a.deadline.daysLeft ?? 99999;
        const bd = b.deadline.daysLeft ?? 99999;
        return ad - bd;
      }
      if (sort === "progresso") return b.breakdown.total - a.breakdown.total;
      if (sort === "prioridade")
        return priorityRank[a.goal.priority] - priorityRank[b.goal.priority];
      return b.goal.createdAt.localeCompare(a.goal.createdAt);
    });
    return list;
  }, [base, statusTab, sort]);

  const activeFilters =
    (category !== "todas" ? 1 : 0) +
    (priority !== "todas" ? 1 : 0) +
    (cadence !== "todas" ? 1 : 0);

  const otherTab: StatusTab = statusTab === "pendentes" ? "concluidas" : "pendentes";
  const otherTabCount = statusCounts[otherTab];

  return (
    <div className="space-y-5">
      {/* ── Metas por mês ─────────────────────────────── */}
      <section className="card p-4" aria-label="Metas por mês">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <span className="grid h-8 w-8 place-items-center rounded-lg bg-iris-soft text-iris-dark">
              <CalendarDays className="h-4 w-4" />
            </span>
            <div>
              <h2 className="font-display text-[15px] font-bold leading-tight text-ink">
                Metas por mês
              </h2>
              <p className="text-[11.5px] text-ink-faint">
                Toque em um mês para ver só as metas dele
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => changeYear(-1)}
              aria-label="Ano anterior"
              className="grid h-8 w-8 place-items-center rounded-lg border border-line text-ink-soft transition-colors hover:border-iris/50 hover:text-ink"
            >
              <ChevronLeft className="h-4 w-4" />
            </button>
            <span className="min-w-[42px] text-center font-display text-[14px] font-bold tabular text-ink">
              {year}
            </span>
            <button
              type="button"
              onClick={() => changeYear(1)}
              aria-label="Próximo ano"
              disabled={year >= today.getFullYear() + 1}
              className="grid h-8 w-8 place-items-center rounded-lg border border-line text-ink-soft transition-colors hover:border-iris/50 hover:text-ink disabled:cursor-not-allowed disabled:opacity-40"
            >
              <ChevronRight className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={() => setMonth("todas")}
              aria-pressed={month === "todas"}
              className={cn(
                "ml-1 h-8 rounded-lg border px-2.5 text-[12px] font-semibold transition-all",
                month === "todas"
                  ? "border-transparent bg-iris text-white shadow-card"
                  : "border-line text-ink-soft hover:border-iris/50 hover:text-ink",
              )}
            >
              Todas ({views.length})
            </button>
          </div>
        </div>

        <div className="grid grid-cols-3 gap-2 sm:grid-cols-4 lg:grid-cols-6">
          {monthCards.map((m) => {
            const active = month === m.key;
            return (
              <button
                key={m.key}
                type="button"
                data-month={m.key}
                aria-pressed={active}
                onClick={() => setMonth(active ? "todas" : m.key)}
                title={
                  m.total
                    ? `${monthTitle(m.key)} · ${m.total} ${m.total === 1 ? "meta" : "metas"} · ${m.pending} ${m.pending === 1 ? "pendente" : "pendentes"} · ${m.done} ${m.done === 1 ? "concluída" : "concluídas"}`
                    : `${monthTitle(m.key)} · sem metas`
                }
                data-total={m.total}
                data-pending={m.pending}
                data-done={m.done}
                className={cn(
                  "flex flex-col gap-1.5 rounded-xl border p-2.5 text-left transition-all",
                  active
                    ? "border-transparent bg-iris text-white shadow-card"
                    : m.total
                      ? "border-line bg-surface hover:border-iris/50 hover:shadow-card"
                      : "border-dashed border-line/70 opacity-60 hover:opacity-100",
                )}
              >
                <span className="flex items-center justify-between gap-1">
                  <span
                    className={cn(
                      "truncate text-[12.5px] font-bold",
                      active ? "text-white" : "text-ink",
                    )}
                  >
                    {m.name}
                  </span>
                  {m.current ? (
                    <>
                      <span
                        className={cn(
                          "h-1.5 w-1.5 shrink-0 rounded-full sm:hidden",
                          active ? "bg-white" : "bg-iris",
                        )}
                        aria-label="Mês atual"
                      />
                      <span
                        className={cn(
                          "hidden shrink-0 rounded-pill px-1.5 py-0.5 text-[8.5px] font-bold uppercase tracking-wide sm:inline",
                          active ? "bg-white/20 text-white" : "bg-iris-soft text-iris-dark",
                        )}
                      >
                        atual
                      </span>
                    </>
                  ) : null}
                </span>
                <span
                  className={cn(
                    "flex items-center justify-between gap-1 text-[11px] font-medium tabular",
                    active ? "text-white/85" : "text-ink-faint",
                  )}
                >
                  <span>{m.total === 0 ? "sem metas" : `${m.total} ${m.total === 1 ? "meta" : "metas"}`}</span>
                  {m.total > 0 ? (
                    <span className={cn("font-bold", active ? "text-white" : "text-iris")}>
                      {Math.round(m.progress)}%
                    </span>
                  ) : null}
                </span>
                {m.total > 0 ? (
                  <span
                    className={cn(
                      "flex items-center justify-between gap-1 text-[10px] font-semibold tabular",
                      active ? "text-white/80" : "text-ink-faint",
                    )}
                  >
                    <span
                      className="inline-flex items-center gap-1 whitespace-nowrap"
                      title={`${m.pending} ${m.pending === 1 ? "meta pendente" : "metas pendentes"}`}
                    >
                      <span
                        className={cn(
                          "h-1.5 w-1.5 shrink-0 rounded-full",
                          active ? "bg-white/70" : "bg-amber",
                        )}
                      />
                      {m.pending}
                      <span className="hidden sm:inline">pend.</span>
                    </span>
                    <span
                      className="inline-flex items-center gap-1 whitespace-nowrap"
                      title={`${m.done} ${m.done === 1 ? "meta concluída" : "metas concluídas"}`}
                    >
                      <span
                        className={cn(
                          "h-1.5 w-1.5 shrink-0 rounded-full",
                          active ? "bg-white" : "bg-jade",
                        )}
                      />
                      {m.done}
                      <span className="hidden sm:inline">conc.</span>
                    </span>
                  </span>
                ) : null}
                <span
                  className={cn(
                    "block h-1 w-full overflow-hidden rounded-full",
                    active ? "bg-white/25" : "bg-ink/[0.06]",
                  )}
                >
                  <span
                    className="block h-full rounded-full transition-all"
                    style={{
                      width: `${Math.min(100, Math.max(0, m.progress))}%`,
                      background: active ? "#fff" : "#4F46E5",
                    }}
                  />
                </span>
              </button>
            );
          })}
        </div>
      </section>

      {/* barra de filtros */}
      <div className="card p-4">
        <div className="flex flex-wrap items-center gap-3">
          <div className="relative min-w-[200px] flex-1">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-faint" />
            <Input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Buscar por nome, descrição ou categoria…"
              className="pl-9"
            />
          </div>

          <Button
            variant={activeFilters ? "secondary" : "outline"}
            leadingIcon={<SlidersHorizontal className="h-4 w-4" />}
            onClick={() => setFiltersOpen((v) => !v)}
          >
            Filtros{activeFilters ? ` (${activeFilters})` : ""}
          </Button>

          <div className="flex items-center gap-2">
            <select
              value={sort}
              onChange={(e) => setSort(e.target.value as SortKey)}
              className="h-11 rounded-xl border border-line bg-surface px-3 text-[13px] font-medium text-ink focus:border-iris focus:outline-none"
              aria-label="Ordenar"
            >
              <option value="prazo">Ordenar: prazo</option>
              <option value="progresso">Ordenar: progresso</option>
              <option value="prioridade">Ordenar: prioridade</option>
              <option value="criacao">Ordenar: criação</option>
            </select>
            <Segmented
              value={layout}
              onChange={setLayout}
              options={[
                { value: "grid", label: "", icon: <LayoutGrid className="h-4 w-4" /> },
                { value: "list", label: "", icon: <List className="h-4 w-4" /> },
              ]}
            />
          </div>

          <Button leadingIcon={<Plus className="h-4 w-4" />} onClick={() => setFormOpen(true)}>
            Nova meta
          </Button>
        </div>

        {filtersOpen ? (
          <div className="mt-4 grid gap-4 border-t border-line pt-4 sm:grid-cols-3">
            <div>
              <p className="mb-1.5 text-[13px] font-semibold text-ink-soft">Categoria</p>
              <select
                value={category}
                onChange={(e) => setCategory(e.target.value)}
                className="h-10 w-full rounded-xl border border-line bg-surface px-3 text-[13px] text-ink focus:border-iris focus:outline-none"
              >
                <option value="todas">Todas</option>
                {state.categories.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <p className="mb-1.5 text-[13px] font-semibold text-ink-soft">Prioridade</p>
              <select
                value={priority}
                onChange={(e) => setPriority(e.target.value as GoalPriority | "todas")}
                className="h-10 w-full rounded-xl border border-line bg-surface px-3 text-[13px] text-ink focus:border-iris focus:outline-none"
              >
                <option value="todas">Todas</option>
                {(Object.keys(PRIORITY_LABEL) as GoalPriority[]).map((p) => (
                  <option key={p} value={p}>
                    {PRIORITY_LABEL[p]}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <p className="mb-1.5 text-[13px] font-semibold text-ink-soft">Período</p>
              <select
                value={cadence}
                onChange={(e) => setCadence(e.target.value as GoalCadence | "todas")}
                className="h-10 w-full rounded-xl border border-line bg-surface px-3 text-[13px] text-ink focus:border-iris focus:outline-none"
              >
                <option value="todas">Todos</option>
                {(Object.keys(CADENCE_LABEL) as GoalCadence[]).map((c) => (
                  <option key={c} value={c}>
                    {CADENCE_LABEL[c]}
                  </option>
                ))}
              </select>
            </div>
          </div>
        ) : null}
      </div>

      <div className="space-y-2">
        {/* abas: pendentes ou concluídas, antes de mostrar as metas */}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div
            role="tablist"
            aria-label="Situação das metas"
            className="inline-flex items-center gap-1 rounded-xl border border-line bg-surface p-1 shadow-card"
          >
            {(
              [
                { key: "pendentes", label: "Pendentes", dot: "bg-amber" },
                { key: "concluidas", label: "Concluídas", dot: "bg-jade" },
              ] as const
            ).map((tab) => {
              const active = statusTab === tab.key;
              return (
                <button
                  key={tab.key}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  aria-pressed={active}
                  data-status-tab={tab.key}
                  onClick={() => setStatusTab(tab.key)}
                  className={cn(
                    "inline-flex h-8 items-center gap-1.5 rounded-lg px-2.5 text-[12.5px] font-semibold transition-all sm:px-3",
                    active
                      ? "bg-iris text-white shadow-card"
                      : "text-ink-soft hover:bg-ink/[0.04] hover:text-ink",
                  )}
                >
                  <span
                    className={cn(
                      "h-1.5 w-1.5 shrink-0 rounded-full",
                      active ? "bg-white/80" : tab.dot,
                    )}
                    aria-hidden
                  />
                  {tab.label}
                  <span
                    className={cn(
                      "rounded-pill px-1.5 py-0.5 text-[10.5px] font-bold tabular",
                      active ? "bg-white/20 text-white" : "bg-ink/[0.06] text-ink-soft",
                    )}
                  >
                    {statusCounts[tab.key]}
                  </span>
                </button>
              );
            })}
          </div>

          {month !== "todas" ? (
            <button
              type="button"
              onClick={() => setMonth("todas")}
              className="text-[12px] font-semibold text-iris transition-colors hover:underline"
            >
              Ver todas as metas
            </button>
          ) : null}
        </div>

        <p className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[13px] text-ink-faint">
          {month !== "todas" ? (
            <>
              <strong className="font-semibold text-ink-soft">{monthTitle(month)}</strong>
              <span aria-hidden className="text-line">
                ·
              </span>
            </>
          ) : null}
          <span>
            {base.length} {base.length === 1 ? "meta" : "metas"}
            {activeFilters ? " com filtros" : ""}
          </span>
          {base.length ? (
            <>
              <span className="inline-flex items-center gap-1.5">
                <span className="h-1.5 w-1.5 rounded-full bg-amber" aria-hidden />
                {statusCounts.pendentes} {statusCounts.pendentes === 1 ? "pendente" : "pendentes"}
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="h-1.5 w-1.5 rounded-full bg-jade" aria-hidden />
                {statusCounts.concluidas} {statusCounts.concluidas === 1 ? "concluída" : "concluídas"}
              </span>
            </>
          ) : null}
        </p>
      </div>

      {filtered.length === 0 ? (
        <EmptyState
          icon={<Search className="h-5 w-5" />}
          title={
            month !== "todas"
              ? `Nenhuma meta ${statusTab === "pendentes" ? "pendente" : "concluída"} em ${monthTitle(month)}`
              : `Nenhuma meta ${statusTab === "pendentes" ? "pendente" : "concluída"} encontrada`
          }
          description={
            otherTabCount > 0
              ? `Você tem ${otherTabCount} ${otherTab === "pendentes" ? "pendente" : "concluída"}${otherTabCount === 1 ? "" : "s"} aqui.`
              : month !== "todas"
                ? "Troque de mês nos cartões acima ou veja todas as metas de uma vez."
                : "Ajuste os filtros ou cadastre uma nova meta para começar a acompanhar."
          }
          action={
            <div className="flex flex-wrap justify-center gap-2">
              {otherTabCount > 0 ? (
                <Button variant="secondary" onClick={() => setStatusTab(otherTab)}>
                  Ver {otherTab === "pendentes" ? "pendentes" : "concluídas"} ({otherTabCount})
                </Button>
              ) : null}
              {month !== "todas" ? (
                <Button variant="secondary" onClick={() => setMonth("todas")}>
                  Ver todas as metas
                </Button>
              ) : null}
              <Button leadingIcon={<Plus className="h-4 w-4" />} onClick={() => setFormOpen(true)}>
                Nova meta
              </Button>
            </div>
          }
        />
      ) : (
        <div
          className={cn(
            layout === "grid"
              ? "grid gap-4 sm:grid-cols-2 xl:grid-cols-3"
              : "grid gap-3 xl:grid-cols-2",
          )}
        >
          {filtered.map((v) => (
            <GoalCard
              key={v.goal.id}
              view={v}
              compact={layout === "list"}
              showMonth={month === "todas"}
              onOpenProgress={setProgressTarget}
            />
          ))}
        </div>
      )}

      <QuickGoalModal
        open={formOpen}
        onClose={() => setFormOpen(false)}
        defaultMonth={month !== "todas" ? month : undefined}
        onAdvanced={() => {
          setFormOpen(false);
          setAdvancedOpen(true);
        }}
      />
      <GoalFormModal
        open={advancedOpen}
        onClose={() => setAdvancedOpen(false)}
        defaultMonth={month !== "todas" ? month : undefined}
      />
      <ProgressUpdateModal
        view={progressTarget}
        open={Boolean(progressTarget)}
        onClose={() => setProgressTarget(null)}
      />
    </div>
  );
}
