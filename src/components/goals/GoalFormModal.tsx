"use client";

import { useEffect, useMemo, useState } from "react";
import { Plus, Sparkles, Trash2 } from "lucide-react";
import { Modal } from "@/components/ui/Modal";
import { suggestSteps } from "@/app/actions/ai";
import { Button } from "@/components/ui/Button";
import { Field, Input, Label, Segmented, Select, Textarea } from "@/components/ui/Field";
import { Icon, ICON_NAMES } from "@/components/ui/Icon";
import { useToast } from "@/components/ui/Toast";
import { useStore } from "@/lib/data/store";
import {
  CADENCE_LABEL,
  CATEGORY_PALETTE,
  PRIORITY_LABEL,
  SCOPE_LABEL,
  UNIT_OPTIONS,
} from "@/lib/constants";
import type { Goal, GoalCadence, GoalPriority, GoalScope } from "@/lib/types";
import { toISODate } from "@/lib/utils";
import {
  currentMonthKey,
  decodeGoalMonths,
  derivedGoalMonth,
  effectiveGoalMonth,
  isValidMonthKey,
} from "@/lib/goal-month";

type TrackMode = "valor" | "etapas" | "misto";

interface Props {
  open: boolean;
  onClose: () => void;
  goal?: Goal | null;
  defaultCategoryId?: string;
  /** Mês já selecionado na página (ex.: filtro de Novembro). */
  defaultMonth?: string;
}

function parseNumber(value: string): number | null {
  if (!value.trim()) return null;
  const normalized = value
    .replace(/\s/g, "")
    .replace(/\.(?=\d{3}(\D|$))/g, "")
    .replace(",", ".");
  const n = Number(normalized);
  return Number.isFinite(n) ? n : null;
}

export function GoalFormModal({ open, onClose, goal, defaultCategoryId, defaultMonth }: Props) {
  const { state, addGoal, updateGoal, addStep, updateStep, deleteStep, addCategory, saveGoalMonth } =
    useStore();
  const { toast } = useToast();

  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [categoryId, setCategoryId] = useState("");
  const [scope, setScope] = useState<GoalScope>("neutro");
  const [priority, setPriority] = useState<GoalPriority>("media");
  const [cadence, setCadence] = useState<GoalCadence>("sem-prazo");
  const [startDate, setStartDate] = useState("");
  const [dueDate, setDueDate] = useState("");
  const [month, setMonth] = useState("");
  const [monthTouched, setMonthTouched] = useState(false);
  const [parentGoalId, setParentGoalId] = useState("");
  const [mode, setMode] = useState<TrackMode>("valor");
  const [metricStart, setMetricStart] = useState("");
  const [metricCurrent, setMetricCurrent] = useState("");
  const [metricTarget, setMetricTarget] = useState("");
  const [metricUnit, setMetricUnit] = useState("R$");
  const [direction, setDirection] = useState<"increase" | "decrease">("increase");
  const [icon, setIcon] = useState("target");
  const [notes, setNotes] = useState("");
  const [stepItems, setStepItems] = useState<Array<{ id?: string; title: string }>>([]);
  const [bulkSteps, setBulkSteps] = useState("");
  const [error, setError] = useState("");
  const [aiLoading, setAiLoading] = useState(false);
  const [aiMessage, setAiMessage] = useState("");
  const [newCategory, setNewCategory] = useState<string | null>(null);

  const isEdit = Boolean(goal);

  useEffect(() => {
    if (!open) return;
    setError("");
    if (goal) {
      setTitle(goal.title);
      setDescription(goal.description);
      setCategoryId(goal.categoryId);
      setScope(goal.scope);
      setPriority(goal.priority);
      setCadence(goal.cadence);
      setStartDate(goal.startDate ?? "");
      setDueDate(goal.dueDate ?? "");
      const monthOverrides = decodeGoalMonths(state.achievements);
      setMonth(effectiveGoalMonth(goal, monthOverrides));
      // se a meta já tem mês fixado manualmente, mudar o prazo não sobrescreve
      setMonthTouched(monthOverrides.has(goal.id));
      setParentGoalId(goal.parentGoalId ?? "");
      const hasMetric = goal.metricTarget !== null;
      const stepCount = state.steps.filter((s) => s.goalId === goal.id).length;
      setMode(hasMetric && stepCount > 0 ? "misto" : hasMetric ? "valor" : "etapas");
      setStepItems(
        state.steps
          .filter((s) => s.goalId === goal.id)
          .sort((a, b) => a.position - b.position)
          .map((s) => ({ id: s.id, title: s.title })),
      );
      setBulkSteps("");
      setMetricStart(goal.metricStart !== null ? String(goal.metricStart) : "");
      setMetricCurrent(goal.metricCurrent !== null ? String(goal.metricCurrent) : "");
      setMetricTarget(goal.metricTarget !== null ? String(goal.metricTarget) : "");
      setMetricUnit(goal.metricUnit || "R$");
      setDirection(goal.metricDirection);
      setIcon(goal.icon || "target");
      setNotes(goal.notes);
      setNewCategory(null);
    } else {
      const cat = defaultCategoryId ?? state.categories[0]?.id ?? "";
      setTitle("");
      setDescription("");
      setCategoryId(cat);
      setScope(state.categories.find((c) => c.id === cat)?.scope ?? "neutro");
      setPriority("media");
      setCadence("sem-prazo");
      setStartDate(toISODate());
      setDueDate("");
      setMonth(defaultMonth ?? currentMonthKey());
      setMonthTouched(false);
      setParentGoalId("");
      setMode("valor");
      setMetricStart("");
      setMetricCurrent("");
      setMetricTarget("");
      setMetricUnit("R$");
      setDirection("increase");
      setIcon("target");
      setNotes("");
      setStepItems([]);
      setBulkSteps("");
      setNewCategory(null);
    }
  }, [open, goal, state.categories, state.steps, state.achievements, defaultCategoryId, defaultMonth]);

  const category = state.categories.find((c) => c.id === categoryId);
  const parentCandidates = useMemo(
    () => state.goals.filter((g) => g.id !== goal?.id && g.status === "ativa"),
    [state.goals, goal?.id],
  );

  const syncMonth = (nextStart: string, nextDue: string) => {
    if (monthTouched) return;
    const ref = nextDue || nextStart;
    setMonth(ref ? ref.slice(0, 7) : (defaultMonth ?? currentMonthKey()));
  };

  const submit = () => {
    if (!title.trim()) {
      setError("Dê um nome para a meta.");
      return;
    }
    if (!categoryId) {
      setError("Escolha uma categoria.");
      return;
    }

    const start = parseNumber(metricStart);
    const current = parseNumber(metricCurrent);
    const target = parseNumber(metricTarget);
    const useMetric = mode !== "etapas";

    const payload = {
      title,
      description,
      categoryId,
      scope,
      priority,
      cadence,
      startDate: startDate || null,
      dueDate: dueDate || null,
      parentGoalId: parentGoalId || null,
      metricStart: useMetric ? start : null,
      metricCurrent: useMetric ? current : null,
      metricTarget: useMetric ? target : null,
      metricUnit: useMetric ? metricUnit : "",
      metricDirection: direction,
      icon,
      notes,
    };

    // etapas: linhas novas (textarea em lote) entram depois das editadas
    const bulkLines = bulkSteps
      .split("\n")
      .map((l) => l.trim())
      .filter(Boolean);
    const edited = stepItems.map((s) => ({ id: s.id, title: s.title.trim() }));

    const derivedMonth = derivedGoalMonth({
      dueDate: dueDate || null,
      startDate: startDate || null,
      completedAt: goal?.completedAt ?? null,
      createdAt: goal?.createdAt ?? new Date().toISOString(),
    });
    const monthOverride = isValidMonthKey(month) && month !== derivedMonth ? month : null;

    if (isEdit && goal) {
      updateGoal(goal.id, payload);
      saveGoalMonth(goal.id, monthOverride);

      const original = state.steps.filter((s) => s.goalId === goal.id);
      const keptIds = new Set(edited.filter((s) => s.id).map((s) => s.id as string));

      // remove as etapas que saíram
      original.forEach((s) => {
        if (!keptIds.has(s.id)) deleteStep(s.id);
      });
      // atualiza os títulos alterados / adiciona as novas
      edited.forEach((item) => {
        const clean = item.title.trim();
        if (!clean) return;
        if (item.id) {
          const before = original.find((s) => s.id === item.id);
          if (!before || before.title !== clean) updateStep(item.id, { title: clean });
        } else {
          addStep(goal.id, clean);
        }
      });
      bulkLines.forEach((line) => addStep(goal.id, line));

      toast("Meta e etapas atualizadas.");
    } else {
      const created = addGoal(payload);
      saveGoalMonth(created.id, monthOverride);
      edited
        .map((s) => s.title.trim())
        .filter(Boolean)
        .forEach((line) => addStep(created.id, line));
      bulkLines.forEach((line) => addStep(created.id, line));
      toast("Meta criada com sucesso!");
    }
    onClose();
  };

  const handleSuggestSteps = async () => {
    setAiLoading(true);
    setAiMessage("");
    const result = await suggestSteps({
      title,
      description,
      category: category?.name,
      dueDate,
    });
    setAiLoading(false);
    if (!result.available || !result.data?.steps?.length) {
      setAiMessage(result.message);
      return;
    }
    setStepItems(result.data.steps.map((title) => ({ title })));
    setBulkSteps("");
    setMode((m) => (m === "valor" ? "misto" : m));
    setAiMessage("Etapas sugeridas pela IA — revise e ajuste como quiser.");
  };

  const handleCategoryChange = (id: string) => {
    setCategoryId(id);
    const cat = state.categories.find((c) => c.id === id);
    if (cat) setScope(cat.scope);
  };

  const createCategoryInline = () => {
    const name = newCategory?.trim();
    if (!name) return;
    const created = addCategory({
      name,
      color: CATEGORY_PALETTE[state.categories.length % CATEGORY_PALETTE.length].color,
      icon: "target",
      scope: "neutro",
      isCustom: true,
    });
    setCategoryId(created.id);
    setNewCategory(null);
    toast("Categoria criada.");
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      size="lg"
      title={isEdit ? "Editar meta" : "Nova meta"}
      description={
        isEdit
          ? "Atualize os dados e o progresso da sua meta."
          : "Cadastre um objetivo: o app calcula o progresso e acompanha os prazos."
      }
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Cancelar
          </Button>
          <Button onClick={submit}>{isEdit ? "Salvar alterações" : "Criar meta"}</Button>
        </>
      }
    >
      <div className="space-y-5">
        {error ? (
          <p className="rounded-xl border border-rose/30 bg-rose-soft px-3.5 py-2.5 text-[13px] font-medium text-rose-dark">
            {error}
          </p>
        ) : null}

        <Field label="Nome da meta" htmlFor="goal-title">
          <Input
            id="goal-title"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                submit();
              }
            }}
            placeholder="Ex.: Faturar R$ 100.000"
          />
        </Field>

        <Field label="Descrição" optional htmlFor="goal-desc">
          <Textarea
            id="goal-desc"
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder="Contexto, estratégia e o que significa conquerir essa meta."
          />
        </Field>

        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Categoria" htmlFor="goal-category">
            <div className="flex gap-2">
              <Select
                id="goal-category"
                value={categoryId}
                onChange={(e) => handleCategoryChange(e.target.value)}
              >
                {state.categories.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </Select>
              <button
                type="button"
                onClick={() => setNewCategory(newCategory === "" ? " " : "")}
                className="grid h-11 w-11 shrink-0 place-items-center rounded-xl border border-line text-ink-faint transition-colors hover:border-iris hover:text-iris"
                title="Criar categoria"
              >
                <Plus className="h-4 w-4" />
              </button>
            </div>
            {newCategory !== null ? (
              <div className="mt-2 flex gap-2 animate-fade-in">
                <Input
                  autoFocus
                  value={newCategory.trim()}
                  onChange={(e) => setNewCategory(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") createCategoryInline();
                  }}
                  placeholder="Nome da nova categoria"
                />
                <Button size="sm" variant="secondary" onClick={createCategoryInline}>
                  Criar
                </Button>
              </div>
            ) : null}
          </Field>

          <Field label="Âmbito" hint="Aparece nos resumos pessoal / profissional">
            <Segmented
              value={scope}
              onChange={setScope}
              className="w-full"
              options={(["pessoal", "profissional", "neutro"] as GoalScope[]).map((s) => ({
                value: s,
                label: SCOPE_LABEL[s],
              }))}
            />
          </Field>
        </div>

        <Field label="Acompanhamento" hint="Como o progresso é medido">
          <Segmented
            value={mode}
            onChange={setMode}
            options={[
              { value: "valor", label: "Valor / quantidade" },
              { value: "etapas", label: "Etapas" },
              { value: "misto", label: "Misto" },
            ]}
          />
        </Field>

        {mode !== "etapas" ? (
          <div className="grid gap-4 rounded-xl border border-line bg-ink/[0.02] p-4 sm:grid-cols-3">
            <Field label="Valor inicial" htmlFor="m-start">
              <Input
                id="m-start"
                inputMode="decimal"
                value={metricStart}
                onChange={(e) => setMetricStart(e.target.value)}
                placeholder="0"
              />
            </Field>
            <Field label="Valor atual" htmlFor="m-current">
              <Input
                id="m-current"
                inputMode="decimal"
                value={metricCurrent}
                onChange={(e) => setMetricCurrent(e.target.value)}
                placeholder="0"
              />
            </Field>
            <Field label="Valor desejado" htmlFor="m-target">
              <Input
                id="m-target"
                inputMode="decimal"
                value={metricTarget}
                onChange={(e) => setMetricTarget(e.target.value)}
                placeholder="0"
              />
            </Field>
            <div className="sm:col-span-3 grid gap-4 sm:grid-cols-3">
              <Field label="Unidade de medida">
                <Select value={metricUnit} onChange={(e) => setMetricUnit(e.target.value)}>
                  {UNIT_OPTIONS.map((u) => (
                    <option key={u} value={u}>
                      {u}
                    </option>
                  ))}
                </Select>
              </Field>
              <Field label="Direção do progresso">
                <Segmented
                  value={direction}
                  onChange={setDirection}
                  options={[
                    { value: "increase", label: "Aumentar" },
                    { value: "decrease", label: "Reduzir" },
                  ]}
                />
              </Field>
              <Field label="Direção" optional>
                <p className="text-[12px] leading-relaxed text-ink-faint">
                  {direction === "increase"
                    ? "O progresso cresce quando o valor atual sobe."
                    : "O progresso cresce quando o valor atual desce (ex.: peso)."}
                </p>
              </Field>
            </div>
          </div>
        ) : null}

        {mode !== "valor" ? (
          <Field
            label="Etapas"
            optional
            hint="edite, remova ou adicione — tudo salvo ao confirmar"
          >
            <div className="rounded-xl border border-line bg-ink/[0.02] p-3">
              {stepItems.length > 0 ? (
                <ul className="space-y-1.5">
                  {stepItems.map((item, i) => (
                    <li key={item.id ?? `new-${i}`} className="flex items-center gap-2">
                      <span className="grid h-6 w-6 shrink-0 place-items-center rounded-lg bg-iris-soft text-[11px] font-bold text-iris-dark">
                        {i + 1}
                      </span>
                      <Input
                        value={item.title}
                        onChange={(e) =>
                          setStepItems((prev) =>
                            prev.map((s, j) => (j === i ? { ...s, title: e.target.value } : s)),
                          )
                        }
                        onKeyDown={(e) => {
                          if (e.key === "Enter") {
                            e.preventDefault();
                            setStepItems((prev) => [...prev, { title: "" }]);
                          }
                        }}
                        placeholder="Descreva a etapa"
                        className="h-9 text-[13.5px]"
                      />
                      <button
                        type="button"
                        onClick={() => setStepItems((prev) => prev.filter((_, j) => j !== i))}
                        className="grid h-8 w-8 shrink-0 place-items-center rounded-lg text-ink-faint transition-colors hover:bg-rose-soft hover:text-rose"
                        aria-label="Remover etapa"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="py-1 text-[12.5px] text-ink-faint">
                  Nenhuma etapa ainda. Use o botão abaixo ou deixe a IA sugerir.
                </p>
              )}

              <button
                type="button"
                onClick={() => setStepItems((prev) => [...prev, { title: "" }])}
                className="mt-2 inline-flex items-center gap-1.5 text-[12.5px] font-semibold text-iris hover:underline"
              >
                <Plus className="h-3.5 w-3.5" /> Adicionar etapa
              </button>
            </div>

            <div className="mt-2">
              <Textarea
                id="goal-steps"
                value={bulkSteps}
                onChange={(e) => setBulkSteps(e.target.value)}
                placeholder={
                  "Ou cole várias etapas de uma vez (uma por linha)\nCriar ideia\nDefinir produto"
                }
                className="min-h-[72px] text-[13.5px]"
              />
            </div>

            <div className="mt-2 flex flex-wrap items-center gap-2">
              <Button
                type="button"
                size="sm"
                variant="secondary"
                loading={aiLoading}
                leadingIcon={<Sparkles className="h-3.5 w-3.5" />}
                onClick={handleSuggestSteps}
              >
                Sugerir etapas com IA
              </Button>
              {aiMessage ? (
                <span className="text-[12px] text-ink-faint">{aiMessage}</span>
              ) : null}
            </div>
          </Field>
        ) : null}

        <div className="grid gap-4 sm:grid-cols-3">
          <Field label="Data de início" htmlFor="goal-start">
            <Input
              id="goal-start"
              type="date"
              value={startDate}
              onChange={(e) => {
                const value = e.target.value;
                setStartDate(value);
                syncMonth(value, dueDate);
              }}
            />
          </Field>
          <Field label="Prazo final" optional htmlFor="goal-due">
            <Input
              id="goal-due"
              type="date"
              value={dueDate}
              onChange={(e) => {
                const value = e.target.value;
                setDueDate(value);
                syncMonth(startDate, value);
              }}
            />
          </Field>
          <Field label="Mês de referência" hint="usado no filtro por mês" htmlFor="goal-month">
            <Input
              id="goal-month"
              type="month"
              value={month}
              onChange={(e) => {
                setMonth(e.target.value);
                setMonthTouched(true);
              }}
            />
          </Field>
        </div>

        <div className="grid gap-4 sm:grid-cols-3">
          <Field label="Prioridade">
            <Select value={priority} onChange={(e) => setPriority(e.target.value as GoalPriority)}>
              {(Object.keys(PRIORITY_LABEL) as GoalPriority[]).map((p) => (
                <option key={p} value={p}>
                  {PRIORITY_LABEL[p]}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Período">
            <Select value={cadence} onChange={(e) => setCadence(e.target.value as GoalCadence)}>
              {(Object.keys(CADENCE_LABEL) as GoalCadence[]).map((c) => (
                <option key={c} value={c}>
                  {CADENCE_LABEL[c]}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Meta principal" optional hint="vincula esta meta a uma maior">
            <Select value={parentGoalId} onChange={(e) => setParentGoalId(e.target.value)}>
              <option value="">Sem vínculo</option>
              {parentCandidates.map((g) => (
                <option key={g.id} value={g.id}>
                  {g.title}
                </option>
              ))}
            </Select>
          </Field>
        </div>

        <Field label="Ícone">
          <div className="flex flex-wrap gap-1.5 rounded-xl border border-line bg-ink/[0.02] p-2.5">
            {ICON_NAMES.map((name) => (
              <button
                key={name}
                type="button"
                onClick={() => setIcon(name)}
                className={`grid h-9 w-9 place-items-center rounded-lg transition-all ${
                  icon === name
                    ? "bg-iris text-white shadow-card"
                    : "text-ink-faint hover:bg-ink/5 hover:text-ink"
                }`}
                aria-label={name}
              >
                <Icon name={name} className="h-[17px] w-[17px]" />
              </button>
            ))}
          </div>
        </Field>

        <Field label="Observações" optional htmlFor="goal-notes">
          <Textarea
            id="goal-notes"
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            placeholder="Estratégia, riscos, referências."
          />
        </Field>
      </div>
    </Modal>
  );
}
