import Link from "next/link";
import { requireCoach } from "@/lib/supabase/guards";
import { kyivToday } from "@/lib/weekdays";
import { createNewClient, logNutritionStatusFromList } from "./actions";

type WorkoutLog = {
  client_id: string;
  status: string | null;
  rpe: number | null;
};

type RegularityLog = {
  client_id: string;
  weight: string | null;
  actual_reps: string | null;
};

const REGULARITY_WINDOW_DAYS = 14;
const REGULARITY_THRESHOLD = 0.7;
const ARCHIVED_STATUS = "Архів";

const REGULARITY_RANK: Record<string, number> = {
  "Не користується профілем": 0,
  "Нерегулярно": 1,
  "Регулярно": 2,
};

const REGULARITY_COLORS: Record<string, string> = {
  "Не користується профілем": "#f87171",
  "Нерегулярно": "#facc15",
  "Регулярно": "#4ade80",
};

function computeRegularity(logs: RegularityLog[]): { status: string; ratio: number | null } {
  if (logs.length === 0) return { status: "Не користується профілем", ratio: null };
  const filled = logs.filter((l) => l.weight && l.actual_reps).length;
  const ratio = filled / logs.length;
  return { status: ratio >= REGULARITY_THRESHOLD ? "Регулярно" : "Нерегулярно", ratio };
}

const STAGNATION_MIN_LOGS = 3;
const STAGNATION_MIN_DAYS = 14;

function isStagnant(logs: { date: string; weight: string | null }[]): boolean {
  const withWeight = logs.filter((l) => l.weight).slice(0, STAGNATION_MIN_LOGS);
  if (withWeight.length < STAGNATION_MIN_LOGS) return false;
  const firstWeight = withWeight[0].weight;
  if (!withWeight.every((l) => l.weight === firstWeight)) return false;
  const newest = new Date(withWeight[0].date).getTime();
  const oldest = new Date(withWeight[withWeight.length - 1].date).getTime();
  return (newest - oldest) / (1000 * 60 * 60 * 24) >= STAGNATION_MIN_DAYS;
}

const NUTRITION_COLORS: Record<string, string> = {
  "Регулярно": "#4ade80",
  "Нерегулярно": "#facc15",
  "Не звітує": "#f87171",
};

function formatRpe(value: number | null) {
  return value == null ? "—" : value.toFixed(1);
}

export default async function AdminPage({
  searchParams,
}: {
  searchParams: Promise<{ level?: string; nutrition?: string; status?: string }>;
}) {
  const { level: levelFilter, nutrition: nutritionFilter, status: statusFilter } = await searchParams;
  const { supabase } = await requireCoach();

  const { data: clients } = await supabase
    .from("clients")
    .select("id, name, email, level, role, client_status")
    .order("name", { ascending: true });

  const realClients = (clients || []).filter((c) => c.role !== "coach");
  const clientIds = realClients.map((c) => c.id);

  const { data: logs } =
    clientIds.length > 0
      ? await supabase
          .from("workout_logs")
          .select("client_id, status, rpe")
          .in("client_id", clientIds)
      : { data: [] as WorkoutLog[] };

  const kpiByClient = new Map<string, { avgRpe: number | null }>();
  realClients.forEach((c) => {
    const clientLogs = (logs || []).filter((l) => l.client_id === c.id);
    const rpeValues = clientLogs.map((l) => l.rpe).filter((v): v is number => v != null);
    const avgRpe =
      rpeValues.length > 0 ? rpeValues.reduce((sum, v) => sum + v, 0) / rpeValues.length : null;

    kpiByClient.set(c.id, { avgRpe });
  });

  const today = kyivToday();
  const monthPrefix = today.slice(0, 7); // YYYY-MM
  const [ty, tm, td] = today.split("-").map(Number);
  const windowStart = new Date(Date.UTC(ty, tm - 1, td - REGULARITY_WINDOW_DAYS))
    .toISOString()
    .slice(0, 10);

  const { data: regularityLogsRaw } =
    clientIds.length > 0
      ? await supabase
          .from("workout_logs")
          .select("client_id, weight, actual_reps")
          .in("client_id", clientIds)
          .gte("date", windowStart)
      : { data: [] as RegularityLog[] };

  const regularityByClient = new Map<string, { status: string; ratio: number | null }>();
  realClients.forEach((c) => {
    const clientLogs = (regularityLogsRaw || []).filter((l) => l.client_id === c.id);
    regularityByClient.set(c.id, computeRegularity(clientLogs));
  });

  const { data: stagnationLogsRaw } =
    clientIds.length > 0
      ? await supabase
          .from("workout_logs")
          .select("client_id, exercise_id, date, weight")
          .in("client_id", clientIds)
          .order("date", { ascending: false })
      : { data: [] as { client_id: string; exercise_id: string; date: string; weight: string | null }[] };

  const logsByClientExercise = new Map<string, { date: string; weight: string | null }[]>();
  (stagnationLogsRaw || []).forEach((l) => {
    const key = `${l.client_id}:${l.exercise_id}`;
    if (!logsByClientExercise.has(key)) logsByClientExercise.set(key, []);
    logsByClientExercise.get(key)!.push({ date: l.date, weight: l.weight });
  });

  const stagnantCountByClient = new Map<string, number>();
  realClients.forEach((c) => stagnantCountByClient.set(c.id, 0));
  logsByClientExercise.forEach((exerciseLogs, key) => {
    if (!isStagnant(exerciseLogs)) return;
    const clientId = key.split(":")[0];
    stagnantCountByClient.set(clientId, (stagnantCountByClient.get(clientId) ?? 0) + 1);
  });

  const { data: nutritionLogs } =
    clientIds.length > 0
      ? await supabase
          .from("nutrition_status_log")
          .select("client_id, date, status")
          .in("client_id", clientIds)
          .order("date", { ascending: false })
      : { data: [] as { client_id: string; date: string; status: string }[] };

  const screenshotWindowStart = new Date(Date.UTC(ty, tm - 1, td - 30)).toISOString().slice(0, 10);

  const { data: screenshotLogs } =
    clientIds.length > 0
      ? await supabase
          .from("nutrition_screenshots")
          .select("client_id, date")
          .in("client_id", clientIds)
          .order("date", { ascending: false })
      : { data: [] as { client_id: string; date: string }[] };

  const nutritionByClient = new Map<
    string,
    {
      status: string | null;
      notReportingCount: number;
      screenshotCount30d: number;
      lastScreenshotDate: string | null;
      mismatch: boolean;
    }
  >();
  realClients.forEach((c) => {
    const clientLogs = (nutritionLogs || []).filter((l) => l.client_id === c.id);
    const status = clientLogs[0]?.status ?? null;
    const notReportingCount = clientLogs.filter(
      (l) => l.date.startsWith(monthPrefix) && l.status === "Не звітує"
    ).length;

    const clientScreenshots = (screenshotLogs || []).filter((s) => s.client_id === c.id);
    const screenshotCount30d = clientScreenshots.filter((s) => s.date >= screenshotWindowStart).length;
    const lastScreenshotDate = clientScreenshots[0]?.date ?? null;
    const mismatch =
      (status === "Регулярно" && screenshotCount30d === 0) ||
      (status === "Не звітує" && screenshotCount30d > 0);

    nutritionByClient.set(c.id, {
      status,
      notReportingCount,
      screenshotCount30d,
      lastScreenshotDate,
      mismatch,
    });
  });

  // Архівних клієнтів ховаємо за замовчуванням — видно лише якщо явно обрати
  // "Архів" у фільтрі статусу.
  const activeClients = realClients.filter((c) => c.client_status !== ARCHIVED_STATUS);

  const levels = Array.from(new Set(realClients.map((c) => c.level).filter(Boolean))) as string[];
  const baseClients = statusFilter === ARCHIVED_STATUS ? realClients : activeClients;
  let filteredClients = levelFilter
    ? baseClients.filter((c) => c.level === levelFilter)
    : baseClients;
  if (nutritionFilter) {
    filteredClients =
      nutritionFilter === "Не вказано"
        ? filteredClients.filter((c) => !nutritionByClient.get(c.id)?.status)
        : filteredClients.filter((c) => nutritionByClient.get(c.id)?.status === nutritionFilter);
  }
  if (statusFilter) {
    filteredClients =
      statusFilter === "Не вказано"
        ? filteredClients.filter((c) => !c.client_status)
        : filteredClients.filter((c) => c.client_status === statusFilter);
  }

  filteredClients = [...filteredClients].sort((a, b) => {
    const ra = regularityByClient.get(a.id)!;
    const rb = regularityByClient.get(b.id)!;
    const rankDiff = REGULARITY_RANK[ra.status] - REGULARITY_RANK[rb.status];
    if (rankDiff !== 0) return rankDiff;
    return (ra.ratio ?? 0) - (rb.ratio ?? 0);
  });

  const needsAttention = activeClients
    .map((c) => {
      const reg = regularityByClient.get(c.id)!;
      const nut = nutritionByClient.get(c.id)!;
      const reasons: string[] = [];

      if (reg.status === "Не користується профілем") reasons.push("не тренується (0 за 14д)");
      else if (reg.status === "Нерегулярно") reasons.push(`тренується нерегулярно (${Math.round((reg.ratio ?? 0) * 100)}%)`);

      if (nut.screenshotCount30d === 0) reasons.push("немає скрінів харчування 30д");
      else if (nut.mismatch) reasons.push("розбіжність по харчуванню");

      const stagnantCount = stagnantCountByClient.get(c.id) ?? 0;
      if (stagnantCount > 0) {
        reasons.push(`застій ваги у ${stagnantCount} ${stagnantCount === 1 ? "вправі" : "вправах"}`);
      }

      return { name: c.name, id: c.id, reasons, priority: reasons.length };
    })
    .filter((c) => c.priority > 0)
    .sort((a, b) => b.priority - a.priority);

  const returnQuery = new URLSearchParams({
    ...(levelFilter ? { level: levelFilter } : {}),
    ...(nutritionFilter ? { nutrition: nutritionFilter } : {}),
    ...(statusFilter ? { status: statusFilter } : {}),
  }).toString();

  return (
    <main>
      <section className="authSection">
        <div className="cabinetContainer" style={{ maxWidth: 960 }}>
          <h1 className="sectionTitle">Клієнти</h1>

          <Link href="/admin/calendar-check" className="authNote">
            Перевірити календар →
          </Link>

          {needsAttention.length > 0 && (
            <div className="authCard" style={{ borderColor: "rgba(248,113,113,0.4)" }}>
              <h2 className="cabinetDayTitle" style={{ fontSize: 16 }}>
                ⚠️ Потребує уваги ({needsAttention.length})
              </h2>
              <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                {needsAttention.map((c) => (
                  <div key={c.id} style={{ display: "flex", alignItems: "baseline", gap: 8 }}>
                    <span style={{ color: c.priority >= 2 ? "#f87171" : "#facc15" }}>
                      {"⚠️".repeat(c.priority)}
                    </span>
                    <Link href={`/admin/${c.id}`} style={{ fontWeight: 600, color: "#fff" }}>
                      {c.name}
                    </Link>
                    <span className="authNote">— {c.reasons.join(", ")}</span>
                  </div>
                ))}
              </div>
            </div>
          )}

          <details className="authCard">
            <summary className="cabinetDayTitle" style={{ cursor: "pointer" }}>
              + Додати клієнта
            </summary>
            <form action={createNewClient} className="authForm" style={{ marginTop: 16 }}>
              <div className="adminRow">
                <input name="name" className="adminRowInput" placeholder="Ім'я" required />
                <input name="email" className="adminRowInput" placeholder="Email (необов'язково)" type="email" />
                <input name="level" className="adminRowInput" placeholder="Рівень" />
                <input name="goal" className="adminRowInput" placeholder="Ціль" />
              </div>
              <button type="submit" className="authButton" style={{ justifySelf: "start" }}>
                Створити
              </button>
            </form>
          </details>

          <form method="get" className="adminRow" style={{ gridTemplateColumns: "auto auto auto auto" }}>
            {levels.length > 0 && (
              <select name="level" className="adminRowInput" defaultValue={levelFilter || ""}>
                <option value="">Усі рівні</option>
                {levels.map((lvl) => (
                  <option key={lvl} value={lvl}>
                    {lvl}
                  </option>
                ))}
              </select>
            )}
            <select name="nutrition" className="adminRowInput" defaultValue={nutritionFilter || ""}>
              <option value="">Звітність по харчуванню — усі</option>
              <option value="Регулярно">Регулярно звітує</option>
              <option value="Нерегулярно">Нерегулярно звітує</option>
              <option value="Не звітує">Не звітує</option>
              <option value="Не вказано">Не вказано</option>
            </select>
            <select name="status" className="adminRowInput" defaultValue={statusFilter || ""}>
              <option value="">Статус клієнта — усі (крім архіву)</option>
              <option value="Активний">Активний</option>
              <option value="Неактивний">Неактивний</option>
              <option value="Не вказано">Не вказано</option>
              <option value="Архів">Архів</option>
            </select>
            <button type="submit" className="authButton">
              Фільтр
            </button>
          </form>

          <div className="authCard">
            {filteredClients.length === 0 && (
              <p className="authNote">Клієнтів із цим рівнем немає.</p>
            )}

            {filteredClients.length > 0 && (
              <table className="adminTable">
                <thead>
                  <tr>
                    <th>Ім'я</th>
                    <th>Рівень</th>
                    <th>Регулярність (14д)</th>
                    <th>Сер. RPE</th>
                    <th>Харчування</th>
                    <th>Статус</th>
                    <th></th>
                  </tr>
                </thead>
                <tbody>
                  {filteredClients.map((c) => {
                    const kpi = kpiByClient.get(c.id);
                    const nutrition = nutritionByClient.get(c.id);
                    const regularity = regularityByClient.get(c.id)!;
                    return (
                      <tr key={c.id}>
                        <td>{c.name || "—"}</td>
                        <td>{c.level || "—"}</td>
                        <td>
                          <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                            <span
                              style={{
                                display: "inline-block",
                                width: 9,
                                height: 9,
                                borderRadius: "50%",
                                background: REGULARITY_COLORS[regularity.status] ?? "#999",
                                flexShrink: 0,
                              }}
                            />
                            <span>
                              {regularity.status}
                              {regularity.ratio != null ? ` (${Math.round(regularity.ratio * 100)}%)` : ""}
                            </span>
                          </div>
                        </td>
                        <td>{formatRpe(kpi?.avgRpe ?? null)}</td>
                        <td>
                          <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
                            <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                              {nutrition?.status && (
                                <span
                                  style={{
                                    display: "inline-block",
                                    width: 9,
                                    height: 9,
                                    borderRadius: "50%",
                                    background: NUTRITION_COLORS[nutrition.status] ?? "#999",
                                    flexShrink: 0,
                                  }}
                                />
                              )}
                              <form
                                action={logNutritionStatusFromList}
                                style={{ display: "flex", alignItems: "center", gap: 4 }}
                              >
                                <input type="hidden" name="clientId" value={c.id} />
                                <input type="hidden" name="returnQuery" value={returnQuery} />
                                <select
                                  name="status"
                                  defaultValue={nutrition?.status ?? ""}
                                  style={{
                                    fontSize: 12,
                                    padding: "3px 4px",
                                    borderRadius: 6,
                                    background: "rgba(255,255,255,0.04)",
                                    color: "#fff",
                                    border: "1px solid rgba(255,255,255,0.12)",
                                  }}
                                >
                                  <option value="" disabled>
                                    —
                                  </option>
                                  <option value="Регулярно">Регулярно</option>
                                  <option value="Нерегулярно">Нерегулярно</option>
                                  <option value="Не звітує">Не звітує</option>
                                </select>
                                <button
                                  type="submit"
                                  style={{
                                    fontSize: 12,
                                    padding: "3px 8px",
                                    borderRadius: 6,
                                    border: "1px solid rgba(255,255,255,0.2)",
                                    background: "rgba(255,255,255,0.08)",
                                    color: "#fff",
                                    cursor: "pointer",
                                  }}
                                >
                                  ✓
                                </button>
                              </form>
                              {nutrition?.status === "Не звітує" && nutrition.notReportingCount > 0 && (
                                <span className="authNote">({nutrition.notReportingCount})</span>
                              )}
                            </div>
                            <span className="authNote" style={{ fontSize: 12 }}>
                              Скрінів (30д): {nutrition?.screenshotCount30d ?? 0}
                              {nutrition?.lastScreenshotDate ? ` · останній: ${nutrition.lastScreenshotDate}` : ""}
                              {nutrition?.mismatch && (
                                <span style={{ color: "#facc15" }} title="Позначка тренера не збігається з реальними скрінами">
                                  {" "}
                                  ⚠️ розбіжність
                                </span>
                              )}
                            </span>
                          </div>
                        </td>
                        <td>{c.client_status || "—"}</td>
                        <td>
                          <Link href={`/admin/${c.id}`} className="authNote">
                            Відкрити →
                          </Link>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            )}
          </div>
        </div>
      </section>
    </main>
  );
}
