import { createHash } from "node:crypto";
import { createServerFn } from "@tanstack/react-start";
import { pullDay, pushDays } from "@/lib/apontamentos-blob";
import { dbSource, getSql } from "@/lib/db";
import { juntarCatalogo, lerCatalogo, type CatalogoSync } from "@/lib/catalogo-sync";
import { juntarHoras, lerHoras, type HorasDia } from "@/lib/horas-sync";
import { apontamentoBloqueado, coerceEntry, diaOperacional, diasAte, mergeCores, mergeFechamentos, mergeOutros, mergeProducao, NOITE_DOMINGO, numeroLimpo, parseMachine, podeAlterarApontamento, problemName, readCores, readFechamentos, readGrades, readModelos, readOutros, readProducao, referenciaLimpa, SABADO_DA_NOITE, turnoPeloRelogio, type Cor, type Entry, type Fechamento, type ModeloSalvo, type OutroMatriz, type ProducaoPares, type StationConfig } from "@/lib/perdas";

type SyncResult = {
  entries: Entry[];
  removed: string[];
  grades: Record<string, StationConfig>;
  outros: OutroMatriz[];
  cores: Cor[];
  fechamentos: Fechamento[];
  producao: ProducaoPares[];
  horas: HorasDia | null;
  modelos: ModeloSalvo | null;
  cloud: boolean;
  selo?: string;
  igual?: boolean;
};

function remoto() {
  return dbSource === "neon" || dbSource === "turso";
}

function usesBlob() {
  return !remoto() && Boolean(process.env.BLOB_READ_WRITE_TOKEN?.trim());
}

function cloudOn() {
  return remoto() || Boolean(process.env.BLOB_READ_WRITE_TOKEN?.trim());
}

let acertoPronto: Promise<void> | null = null;

function garantirAcerto() {
  acertoPronto ??= acertarTerceiroTurno()
    .then(() => acertarDomingoDoTerceiro())
    .catch((error) => {
      acertoPronto = null;
      throw error;
    });
  return acertoPronto;
}

async function gravarGrade(sql: Awaited<ReturnType<typeof getSql>>, date: string, key: string, config: unknown) {
  await sql`
    insert into grades (date, key, config)
    values (${date}, ${key}, ${JSON.stringify(config)}::jsonb)
    on conflict (date, key) do update set config = excluded.config
  `;
}

async function acertarDomingoDoTerceiro() {
  if (usesBlob() || !remoto()) return;
  const sql = await getSql();
  const marca = "__acerto_domingo_3__";
  const feito = await sql<{ key: string }>`
    select key from grades where date = ${SABADO_DA_NOITE} and key = ${marca} limit 1
  `;
  if (feito.length > 0) return;
  await sql`
    update apontamentos set date = ${SABADO_DA_NOITE}
    where turno = ${"3"} and date = ${NOITE_DOMINGO}
  `;
  const madrugada = Date.parse("2026-11-09T10:00:00.000Z");
  await sql`
    update apontamentos set date = ${SABADO_DA_NOITE}
    where turno = ${"3"} and date = ${"2026-11-09"} and at < ${madrugada}
  `;
  await moverGrade(sql, "__outros__", readOutros, mergeOutros, (item) => ({ ...item, date: SABADO_DA_NOITE }));
  await moverGrade(sql, "__cores__", readCores, mergeCores, (item) => ({ ...item, date: SABADO_DA_NOITE }));
  await moverGrade(sql, "__fechamento__", readFechamentos, mergeFechamentos, (item) => ({
    ...item,
    date: SABADO_DA_NOITE,
    id: `${SABADO_DA_NOITE}|${item.turno}|${item.machine}`,
  }));
  await moverGrade(sql, "__producao__", readProducao, mergeProducao, (item) => ({
    ...item,
    date: SABADO_DA_NOITE,
    id: `${SABADO_DA_NOITE}|${item.turno}|${item.machine}|${item.numero}`,
  }));
  await gravarGrade(sql, SABADO_DA_NOITE, marca, { em: Date.now() });
}

async function moverGrade<T extends { date: string; turno: string }>(
  sql: Awaited<ReturnType<typeof getSql>>,
  key: string,
  ler: (value: unknown) => T[],
  juntar: (local: T[], remote: T[]) => T[],
  levar: (item: T) => T,
) {
  const domingo = await sql<{ config: unknown }>`
    select config from grades where date = ${NOITE_DOMINGO} and key = ${key}
  `;
  const itens = ler(domingo[0]?.config);
  const vai = itens.filter((item) => item.turno === "3" && item.date === NOITE_DOMINGO).map(levar);
  if (vai.length === 0) return;
  const fica = itens.filter((item) => !(item.turno === "3" && item.date === NOITE_DOMINGO));
  const sabado = await sql<{ config: unknown }>`
    select config from grades where date = ${SABADO_DA_NOITE} and key = ${key}
  `;
  await gravarGrade(sql, SABADO_DA_NOITE, key, juntar(ler(sabado[0]?.config), vai));
  await gravarGrade(sql, NOITE_DOMINGO, key, fica);
}

async function acertarTerceiroTurno() {
  if (usesBlob() || !remoto()) return;
  const sql = await getSql();
  const marca = "2026-11-03";
  const feito = await sql<{ key: string }>`
    select key from grades where date = ${marca} and key = ${"__acerto_terceiro__"} limit 1
  `;
  if (feito.length > 0) return;
  const rows = await sql<{ id: string; date: string; at: number }>`
    select id, date, at from apontamentos where turno = ${"3"}
  `;
  for (const row of rows) {
    const dia = diaOperacional("3", Number(row.at));
    const atual = String(row.date).slice(0, 10);
    if (!dia || dia === atual) continue;
    await sql`update apontamentos set date = ${dia} where id = ${row.id}`;
  }
  await sql`
    insert into grades (date, key, config)
    values (${marca}, ${"__acerto_terceiro__"}, ${JSON.stringify({ em: Date.now() })}::jsonb)
    on conflict (date, key) do nothing
  `;
}

function excelUrl() {
  const raw = process.env.EXCEL_WEBHOOK_URL?.trim();
  if (!raw) return null;
  try {
    const url = new URL(raw);
    if (url.protocol !== "https:" || !url.hostname.endsWith(".powerplatform.com")) return null;
    return url.toString();
  } catch {
    return null;
  }
}

function excelRow(entry: Entry, solas: 1 | -1) {
  return {
    data: entry.date,
    turno: entry.turno,
    maquina: entry.machine,
    estacao: entry.outroId ? "Outros" : entry.station,
    lado: entry.side === "esq" ? "Esq." : "Dir.",
    problema: problemName(entry.problem),
    numero: entry.matrizNumero,
    referencia: entry.matrizRel,
    preparador: entry.autor,
    solas,
  };
}

async function postExcel(entry: Entry, solas: 1 | -1) {
  const url = excelUrl();
  if (!url) return false;
  try {
    const response = await fetch(url, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(excelRow(entry, solas)),
      signal: AbortSignal.timeout(20000),
    });
    return response.status >= 200 && response.status < 300;
  } catch {
    return false;
  }
}

export const enviarPlanilha = createServerFn({ method: "POST" })
  .validator((data: { entry?: unknown; solas?: unknown }) => ({
    entry: coerceEntry(data?.entry),
    solas: data?.solas === -1 ? (-1 as const) : (1 as const),
  }))
  .handler(async ({ data }) => {
    if (!data.entry) return { ok: false as const };
    return { ok: await postExcel(data.entry, data.solas) };
  });

function cleanRemoved(value: unknown): Entry[] {
  if (!Array.isArray(value)) return [];
  return value
    .flatMap((item) => {
      const entry = coerceEntry(item);
      return entry && /^\d{4}-\d{2}-\d{2}$/.test(entry.date) ? [entry] : [];
    })
    .slice(0, 8000);
}

function cleanEntries(value: unknown): Entry[] {
  if (!Array.isArray(value)) return [];
  return value
    .flatMap((item) => {
      const entry = coerceEntry(item);
      return entry && /^\d{4}-\d{2}-\d{2}$/.test(entry.date) ? [entry] : [];
    })
    .slice(0, 8000);
}

function linhaTravada(row: { date: string; turno: string; at: number }) {
  const entry = { date: String(row.date).slice(0, 10), turno: row.turno, at: Number(row.at) };
  return apontamentoBloqueado(entry) || !podeAlterarApontamento(entry);
}

function marcas(qtd: number) {
  return Array.from({ length: qtd }, () => "?").join(", ");
}

async function emLotes<T>(ids: string[], buscar: (lote: string[]) => Promise<T[]>): Promise<T[]> {
  const saida: T[] = [];
  for (let i = 0; i < ids.length; i += 400) {
    saida.push(...(await buscar(ids.slice(i, i + 400))));
  }
  return saida;
}

async function linhasPorId<T>(
  sql: Awaited<ReturnType<typeof getSql>>,
  colunas: string,
  tabela: "apontamentos" | "apontamentos_removidos",
  ids: string[],
): Promise<T[]> {
  if (ids.length === 0) return [];
  if (dbSource === "turso") {
    return emLotes(ids, (lote) =>
      sql.query<T>(`select ${colunas} from ${tabela} where id in (${marcas(lote.length)})`, lote),
    );
  }
  return sql.query<T>(`select ${colunas} from ${tabela} where id = any($1::text[])`, [ids]);
}

async function apagarPorId(
  sql: Awaited<ReturnType<typeof getSql>>,
  tabela: "apontamentos" | "apontamentos_removidos",
  ids: string[],
) {
  if (ids.length === 0) return;
  if (dbSource === "turso") {
    await emLotes(ids, async (lote) => {
      await sql.query(`delete from ${tabela} where id in (${marcas(lote.length)})`, lote);
      return [];
    });
    return;
  }
  await sql.query(`delete from ${tabela} where id = any($1::text[])`, [ids]);
}

async function gravarLote(
  sql: Awaited<ReturnType<typeof getSql>>,
  removed: Entry[],
  revives: string[],
  upserts: Entry[],
) {
  if (removed.length > 0) {
    const ids = removed.map((item) => item.id);
    const rows = await linhasPorId<{ id: string; date: string; turno: string; at: number }>(
      sql,
      "id, date, turno, at",
      "apontamentos",
      ids,
    );
    const bloqueados = new Set(rows.filter(linhaTravada).map((row) => row.id));
    const apagar = removed.filter((item) => !bloqueados.has(item.id));
    if (apagar.length > 0) {
      const apagarIds = apagar.map((item) => item.id);
      await apagarPorId(sql, "apontamentos", apagarIds);
      if (dbSource === "turso") {
        for (const item of apagar) {
          await sql`
            insert into apontamentos_removidos (id, date)
            values (${item.id}, ${item.date})
            on conflict (id) do update set date = excluded.date
          `;
        }
      } else {
        await sql.query(
          `insert into apontamentos_removidos (id, date)
         select * from unnest($1::text[], $2::text[])
         on conflict (id) do update set date = excluded.date`,
          [apagarIds, apagar.map((item) => item.date)],
        );
      }
    }
  }
  if (revives.length > 0) {
    await apagarPorId(sql, "apontamentos_removidos", revives);
  }
  const removedIds = new Set(removed.map((item) => item.id));
  const reviveIds = new Set(revives);
  const candidatos = upserts.filter((entry) => !removedIds.has(entry.id));
  if (candidatos.length === 0) return;
  const ids = candidatos.map((entry) => entry.id);
  const [tombs, existentes] = await Promise.all([
    linhasPorId<{ id: string }>(sql, "id", "apontamentos_removidos", ids),
    linhasPorId<{ id: string; date: string; turno: string; at: number }>(sql, "id, date, turno, at", "apontamentos", ids),
  ]);
  const tombados = new Set(tombs.map((row) => row.id));
  const porId = new Map(existentes.map((row) => [row.id, row]));
  const gravar = candidatos.flatMap((entry) => {
    if (!reviveIds.has(entry.id) && tombados.has(entry.id)) return [];
    const row = porId.get(entry.id);
    if (row && linhaTravada(row)) return [];
    const turnoInformado = entry.turno === "1" || entry.turno === "2" || entry.turno === "3" ? entry.turno : turnoPeloRelogio(entry.at);
    const dia = diaOperacional(turnoInformado, Number(entry.at) || Date.now());
    const salvo = row ? entry : { ...entry, date: dia, turno: turnoInformado };
    if (!row && salvo.date !== dia) return [];
    return [salvo];
  });
  if (gravar.length === 0) return;
  await apagarPorId(sql, "apontamentos_removidos", gravar.map((entry) => entry.id));
  if (dbSource === "turso") {
    for (const entry of gravar) {
      await sql`
        insert into apontamentos (id, date, turno, machine, station, side, problem, at, numero, referencia, autor, outro, cor, cor_nome)
        values (
          ${entry.id}, ${entry.date}, ${entry.turno}, ${entry.machine}, ${entry.station}, ${entry.side}, ${entry.problem},
          ${entry.at}, ${entry.matrizNumero}, ${entry.matrizRel}, ${entry.autor}, ${entry.outroId}, ${entry.corId}, ${entry.corNome}
        )
        on conflict (id) do update set
          date = excluded.date,
          turno = excluded.turno,
          machine = excluded.machine,
          station = excluded.station,
          side = excluded.side,
          problem = excluded.problem,
          at = excluded.at,
          numero = excluded.numero,
          referencia = excluded.referencia,
          autor = excluded.autor,
          outro = excluded.outro,
          cor = excluded.cor,
          cor_nome = excluded.cor_nome
      `;
    }
    return;
  }
  await sql.query(
    `insert into apontamentos (id, date, turno, machine, station, side, problem, at, numero, referencia, autor, outro, cor, cor_nome)
     select * from unnest(
       $1::text[], $2::text[], $3::text[], $4::text[], $5::int[], $6::text[], $7::text[],
       $8::bigint[], $9::text[], $10::text[], $11::text[], $12::text[], $13::text[], $14::text[]
     )
     on conflict (id) do update set
       date = excluded.date,
       turno = excluded.turno,
       machine = excluded.machine,
       station = excluded.station,
       side = excluded.side,
       problem = excluded.problem,
       at = excluded.at,
       numero = excluded.numero,
       referencia = excluded.referencia,
       autor = excluded.autor,
       outro = excluded.outro,
       cor = excluded.cor,
       cor_nome = excluded.cor_nome`,
    [
      gravar.map((entry) => entry.id),
      gravar.map((entry) => entry.date),
      gravar.map((entry) => entry.turno),
      gravar.map((entry) => entry.machine),
      gravar.map((entry) => entry.station),
      gravar.map((entry) => entry.side),
      gravar.map((entry) => entry.problem),
      gravar.map((entry) => entry.at),
      gravar.map((entry) => entry.matrizNumero),
      gravar.map((entry) => entry.matrizRel),
      gravar.map((entry) => entry.autor),
      gravar.map((entry) => entry.outroId),
      gravar.map((entry) => entry.corId),
      gravar.map((entry) => entry.corNome),
    ],
  );
}

export const pushApontamentos = createServerFn({ method: "POST" })
  .validator((data: { upserts?: unknown; removed?: unknown; grades?: unknown; date?: unknown; outros?: unknown; cores?: unknown; fechamentos?: unknown; producao?: unknown; horas?: unknown; revives?: unknown; modelos?: unknown; catalogo?: unknown }) => ({
    upserts: cleanEntries(data?.upserts),
    removed: cleanRemoved(data?.removed),
    grades: readGrades(data?.grades),
    date: typeof data?.date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(data.date) ? data.date : "",
    outros: readOutros(data?.outros),
    cores: readCores(data?.cores),
    fechamentos: readFechamentos(data?.fechamentos),
    producao: readProducao(data?.producao),
    horas: lerHoras(data?.horas),
    revives: Array.isArray(data?.revives) ? data.revives.filter((id): id is string => typeof id === "string").slice(0, 2000) : [],
    modelos: readModelos(data?.modelos),
    catalogo: lerCatalogo(data?.catalogo),
  }))
  .handler(async ({ data }) => {
    if (usesBlob()) {
      await pushDays(
        data.upserts,
        data.removed,
        data.date && Object.keys(data.grades).length > 0 ? { date: data.date, grades: data.grades } : null,
        data.date && data.outros.length > 0 ? { date: data.date, outros: data.outros } : null,
      );
      return { ok: true as const, cloud: true };
    }
    const sql = await getSql();
    await gravarLote(sql, data.removed, data.revives, data.upserts);
    if (data.date) {
      for (const [key, config] of Object.entries(data.grades)) {
        const existing = await sql<{ config: StationConfig }>`
          select config from grades where date = ${data.date} and key = ${key}
        `;
        const prevAt = existing[0]?.config?.salvoEm ?? 0;
        if (existing[0] && prevAt > (config.salvoEm ?? 0)) continue;
        await sql`
          insert into grades (date, key, config)
          values (${data.date}, ${key}, ${JSON.stringify(config)}::jsonb)
          on conflict (date, key) do update set config = excluded.config
        `;
      }
      if (data.outros.length > 0) {
        const existing = await sql<{ config: unknown }>`
          select config from grades where date = ${data.date} and key = ${"__outros__"}
        `;
        const merged = mergeOutros(readOutros(existing[0]?.config), data.outros);
        await sql`
          insert into grades (date, key, config)
          values (${data.date}, ${"__outros__"}, ${JSON.stringify(merged)}::jsonb)
          on conflict (date, key) do update set config = excluded.config
        `;
      }
      if (data.cores.length > 0) {
        const existingCores = await sql<{ config: unknown }>`
          select config from grades where date = ${data.date} and key = ${"__cores__"}
        `;
        const cores = mergeCores(readCores(existingCores[0]?.config), data.cores);
        await sql`
          insert into grades (date, key, config)
          values (${data.date}, ${"__cores__"}, ${JSON.stringify(cores)}::jsonb)
          on conflict (date, key) do update set config = excluded.config
        `;
      }
      if (data.fechamentos.length > 0) {
        const existingFechamentos = await sql<{ config: unknown }>`
          select config from grades where date = ${data.date} and key = ${"__fechamento__"}
        `;
        const fechamentos = mergeFechamentos(readFechamentos(existingFechamentos[0]?.config), data.fechamentos);
        await sql`
          insert into grades (date, key, config)
          values (${data.date}, ${"__fechamento__"}, ${JSON.stringify(fechamentos)}::jsonb)
          on conflict (date, key) do update set config = excluded.config
        `;
      }
      if (data.producao.length > 0) {
        const porData = new Map<string, ProducaoPares[]>();
        for (const item of data.producao) {
          const lista = porData.get(item.date) ?? [];
          lista.push(item);
          porData.set(item.date, lista);
        }
        for (const [date, itens] of porData) {
          const existingProducao = await sql<{ config: unknown }>`
            select config from grades where date = ${date} and key = ${"__producao__"}
          `;
          const producao = mergeProducao(readProducao(existingProducao[0]?.config), itens);
          await sql`
            insert into grades (date, key, config)
            values (${date}, ${"__producao__"}, ${JSON.stringify(producao)}::jsonb)
            on conflict (date, key) do update set config = excluded.config
          `;
        }
      }
    }
    if (data.horas) {
      const existingHoras = await sql<{ config: unknown }>`
        select config from grades where date = ${data.horas.date} and key = ${"__horas__"}
      `;
      const horas = juntarHoras(lerHoras(existingHoras[0]?.config), data.horas) ?? data.horas;
      await sql`
        insert into grades (date, key, config)
        values (${data.horas.date}, ${"__horas__"}, ${JSON.stringify(horas)}::jsonb)
        on conflict (date, key) do update set config = excluded.config
      `;
    }
    if (data.modelos) {
      const existingModelo = await sql<{ config: unknown }>`
        select config from grades where date = ${"modelos"} and key = ${"__modelos__"}
      `;
      const prev = readModelos(existingModelo[0]?.config);
      if (!prev || data.modelos.salvoEm >= prev.salvoEm) {
        await sql`
          insert into grades (date, key, config)
          values (${"modelos"}, ${"__modelos__"}, ${JSON.stringify(data.modelos)}::jsonb)
          on conflict (date, key) do update set config = excluded.config
        `;
      }
    }
    if (data.catalogo) {
      const existingCatalogo = await sql<{ config: unknown }>`
        select config from grades where date = ${"catalogo"} and key = ${"__catalogo__"}
      `;
      const catalogo = juntarCatalogo(lerCatalogo(existingCatalogo[0]?.config), data.catalogo);
      await gravarGrade(sql, "catalogo", "__catalogo__", catalogo);
    }
    return { ok: true as const, cloud: cloudOn() };
  });

function resumo(texto: string) {
  return createHash("md5").update(texto).digest("hex");
}

async function seloTurso(sql: Awaited<ReturnType<typeof getSql>>, date: string) {
  const linhas = await sql<{
    id: string;
    problem: string;
    numero: string;
    referencia: string;
    outro: string;
    cor: string;
    cor_nome: string;
    autor: string;
    at: number;
  }>`
    select id, problem, numero, referencia, coalesce(outro, '') as outro, coalesce(cor, '') as cor,
      coalesce(cor_nome, '') as cor_nome, coalesce(autor, '') as autor, at
    from apontamentos
    where date = ${date}
  `;
  const hashes = linhas
    .map((row) =>
      resumo(
        `${row.id}|${row.problem}|${row.numero}|${row.referencia}|${row.outro}|${row.cor}|${row.cor_nome}|${row.autor}`,
      ),
    )
    .sort();
  const ultimo = linhas.reduce((maior, row) => Math.max(maior, Number(row.at) || 0), 0);
  const fora = await sql<{ id: string }>`select id from apontamentos_removidos where date = ${date}`;
  const grades = await sql<{ date: string; key: string; config: unknown }>`
    select date, key, config from grades
    where date = ${date} or (date = ${"modelos"} and key = ${"__modelos__"})
  `;
  const corpoGrades = grades
    .map((row) => `${row.date}${row.key}${typeof row.config === "string" ? row.config : JSON.stringify(row.config)}`)
    .sort()
    .join("");
  const idsFora = fora.map((row) => row.id).sort();
  return `${linhas.length}.${ultimo}.${resumo(hashes.join(""))}.${idsFora.length}.${resumo(idsFora.join(""))}.${resumo(corpoGrades)}`;
}

async function seloDoDia(sql: Awaited<ReturnType<typeof getSql>>, date: string) {
  if (dbSource === "turso") return seloTurso(sql, date);
  const corpo = await sql<{ n: number; ultimo: string | number; corpo: string }>`
    select count(*)::int as n,
      coalesce(max(at), 0) as ultimo,
      md5(coalesce(string_agg(linha, '' order by linha), '')) as corpo
    from (
      select at,
        md5(
        id || '|' || problem || '|' || numero || '|' || referencia || '|' ||
        coalesce(outro, '') || '|' || coalesce(cor, '') || '|' || coalesce(cor_nome, '') || '|' || coalesce(autor, '')
      ) as linha
      from apontamentos
      where date = ${date}
    ) linhas
  `;
  const removidos = await sql<{ n: number; corpo: string }>`
    select count(*)::int as n, md5(coalesce(string_agg(id, '' order by id), '')) as corpo
    from apontamentos_removidos
    where date = ${date}
  `;
  const grades = await sql<{ corpo: string }>`
    select md5(coalesce(string_agg(date || key || config::text, '' order by date, key), '')) as corpo
    from grades
    where date = ${date} or (date = ${"modelos"} and key = ${"__modelos__"})
  `;
  const linha = corpo[0];
  const fora = removidos[0];
  return `${linha?.n ?? 0}.${linha?.ultimo ?? 0}.${linha?.corpo ?? ""}.${fora?.n ?? 0}.${fora?.corpo ?? ""}.${grades[0]?.corpo ?? ""}`;
}

export const pullApontamentos = createServerFn({ method: "POST" })
  .validator((data: { date?: unknown; selo?: unknown }) => {
    const date = typeof data?.date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(data.date) ? data.date : "";
    const selo = typeof data?.selo === "string" ? data.selo.slice(0, 200) : "";
    return { date, selo };
  })
  .handler(async ({ data }): Promise<SyncResult> => {
    if (!data.date) return { entries: [], removed: [], grades: {}, outros: [], cores: [], fechamentos: [], producao: [], horas: null, modelos: null, cloud: cloudOn() };
    if (usesBlob()) {
      const day = await pullDay(data.date);
      return { entries: day.entries, removed: day.removed, grades: day.grades, outros: day.outros, cores: [], fechamentos: [], producao: [], horas: null, modelos: null, cloud: true };
    }
    await garantirAcerto();
    const sql = await getSql();
    const selo = await seloDoDia(sql, data.date);
    if (data.selo && data.selo === selo) {
      return {
        entries: [],
        removed: [],
        grades: {},
        outros: [],
        cores: [],
        fechamentos: [],
        producao: [],
        horas: null,
        modelos: null,
        cloud: cloudOn(),
        selo,
        igual: true,
      };
    }
    const rows = await sql<{
      id: string;
      date: string;
      turno: string;
      machine: string;
      station: number;
      side: string;
      problem: string;
      at: number;
      numero: string;
      referencia: string;
      autor: string;
      outro: string;
      cor: string;
      cor_nome: string;
    }>`
      select id, date, turno, machine, station, side, problem, at, numero, referencia, autor, outro, cor, cor_nome
      from apontamentos
      where date = ${data.date}
    `;
    const removedRows = await sql<{ id: string }>`
      select id from apontamentos_removidos where date = ${data.date}
    `;
    const entries = rows.flatMap((row) => {
      const entry = coerceEntry({
        id: row.id,
        date: row.date,
        turno: row.turno,
        machine: row.machine,
        station: Number(row.station),
        side: row.side,
        problem: row.problem,
        at: Number(row.at),
        matrizNumero: row.numero,
        matrizRel: row.referencia,
        autor: row.autor,
        outroId: row.outro,
        corId: row.cor,
        corNome: row.cor_nome,
      });
      return entry ? [entry] : [];
    });
    const gradeRows = await sql<{ key: string; config: unknown }>`
      select key, config from grades where date = ${data.date}
    `;
    const outros = readOutros(gradeRows.find((row) => row.key === "__outros__")?.config);
    const cores = readCores(gradeRows.find((row) => row.key === "__cores__")?.config);
    const fechamentos = readFechamentos(gradeRows.find((row) => row.key === "__fechamento__")?.config);
    const producao = readProducao(gradeRows.find((row) => row.key === "__producao__")?.config).filter(
      (item) => item.date === data.date,
    );
    const grades = readGrades(
      Object.fromEntries(
        gradeRows
          .filter((row) => row.key !== "__outros__" && row.key !== "__cores__" && row.key !== "__fechamento__" && row.key !== "__producao__" && row.key !== "__horas__")
          .map((row) => [row.key, row.config]),
      ),
    );
    const modeloRow = await sql<{ config: unknown }>`
      select config from grades where date = ${"modelos"} and key = ${"__modelos__"}
    `;
    return {
      entries,
      removed: removedRows.map((row) => row.id),
      grades,
      outros,
      cores,
      fechamentos,
      producao,
      horas: lerHoras(gradeRows.find((row) => row.key === "__horas__")?.config),
      modelos: readModelos(modeloRow[0]?.config),
      cloud: cloudOn(),
      selo,
    };
  });

export const pullHoras = createServerFn({ method: "POST" })
  .validator((data: { date?: unknown }) => ({
    date: typeof data?.date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(data.date) ? data.date : "",
  }))
  .handler(async ({ data }) => {
    if (!data.date || usesBlob() || !remoto()) return { horas: null as HorasDia | null };
    const sql = await getSql();
    const row = await sql<{ config: unknown }>`
      select config from grades where date = ${data.date} and key = ${"__horas__"} limit 1
    `;
    return { horas: lerHoras(row[0]?.config) };
  });

export const pullCatalogo = createServerFn({ method: "POST" })
  .validator((data: { ok?: unknown }) => ({ ok: data?.ok === true }))
  .handler(async (): Promise<{ catalogo: CatalogoSync | null }> => {
    if (usesBlob() || !remoto()) return { catalogo: null };
    const sql = await getSql();
    const row = await sql<{ config: unknown }>`
      select config from grades where date = ${"catalogo"} and key = ${"__catalogo__"} limit 1
    `;
    return { catalogo: lerCatalogo(row[0]?.config) };
  });

export const pullHistorico = createServerFn({ method: "POST" })
  .validator((data: { ate?: unknown; dias?: unknown; desde?: unknown }) => {
    const ate = typeof data?.ate === "string" && /^\d{4}-\d{2}-\d{2}$/.test(data.ate) ? data.ate : "";
    const desde = typeof data?.desde === "string" && /^\d{4}-\d{2}-\d{2}$/.test(data.desde) ? data.desde : "";
    const dias = typeof data?.dias === "number" && Number.isFinite(data.dias) ? data.dias : 31;
    return { ate, desde, dias: Math.min(31, Math.max(1, Math.floor(dias))) };
  })
  .handler(async ({ data }): Promise<{ entries: Entry[]; producao: ProducaoPares[]; cloud: boolean }> => {
    if (!data.ate) return { entries: [], producao: [], cloud: cloudOn() };
    const datas = data.desde && data.desde <= data.ate ? intervaloDias(data.desde, data.ate) : diasAte(data.ate, data.dias);
    const inicio = datas[0] ?? data.ate;
    if (usesBlob()) {
      const days = await Promise.all(datas.map((date) => pullDay(date)));
      return { entries: days.flatMap((day) => day.entries), producao: [], cloud: true };
    }
    await garantirAcerto();
    const sql = await getSql();
    const rows = await sql<{
      id: string;
      date: string;
      turno: string;
      machine: string;
      station: number;
      side: string;
      problem: string;
      at: number;
      numero: string;
      referencia: string;
      autor: string;
      outro: string;
      cor: string;
      cor_nome: string;
    }>`
      select id, date, turno, machine, station, side, problem, at, numero, referencia, autor, outro, cor, cor_nome
      from apontamentos
      where date >= ${inicio} and date <= ${data.ate}
    `;
    return {
      entries: rows.flatMap((row) => {
        const entry = coerceEntry({
          id: row.id,
          date: String(row.date).slice(0, 10),
          turno: row.turno,
          machine: row.machine,
          station: Number(row.station),
          side: row.side,
          problem: row.problem,
          at: Number(row.at),
          matrizNumero: row.numero,
          matrizRel: row.referencia,
          autor: row.autor,
          outroId: row.outro,
          corId: row.cor,
          corNome: row.cor_nome,
        });
        return entry ? [entry] : [];
      }),
      producao: (
        await sql<{ date: string; config: unknown }>`
          select date, config from grades
          where key = ${"__producao__"} and date >= ${inicio} and date <= ${data.ate}
        `
      )
        .flatMap((row) => readProducao(row.config))
        .filter((item) => item.date >= inicio && item.date <= data.ate),
      cloud: cloudOn(),
    };
  });

export const pullEvolucaoMolde = createServerFn({ method: "POST" })
  .validator((data: {
    machine?: unknown;
    numero?: unknown;
    referencia?: unknown;
    desde?: unknown;
    ate?: unknown;
    turno?: unknown;
    estacao?: unknown;
    lado?: unknown;
    problema?: unknown;
  }) => {
    const machine = parseMachine(data?.machine);
    const numero = typeof data?.numero === "string" ? numeroLimpo(data.numero) : "";
    const referencia = typeof data?.referencia === "string" ? referenciaLimpa(data.referencia) : "";
    const desde = typeof data?.desde === "string" && /^\d{4}-\d{2}-\d{2}$/.test(data.desde) ? data.desde : "";
    const ate = typeof data?.ate === "string" && /^\d{4}-\d{2}-\d{2}$/.test(data.ate) ? data.ate : "";
    const turno = data?.turno === "1" || data?.turno === "2" || data?.turno === "3" || data?.turno === "24" ? data.turno : "24";
    const estacao = typeof data?.estacao === "number" && data.estacao >= 1 && data.estacao <= 8 ? data.estacao : 0;
    const lado = data?.lado === "esq" || data?.lado === "dir" ? data.lado : "";
    const problema = typeof data?.problema === "string" ? data.problema : "";
    return { machine, numero, referencia, desde, ate, turno, estacao, lado, problema };
  })
  .handler(async ({ data }): Promise<{ dias: { date: string; pares: number; motivos: { nome: string; pares: number }[] }[] }> => {
    if (!data.machine || !data.numero || !data.desde || !data.ate || data.desde > data.ate) return { dias: [] };
    if (usesBlob() || !remoto()) return { dias: [] };
    const sql = await getSql();
    const rows = await sql<{
      date: string;
      station: number;
      side: string;
      problem: string;
      outro: string;
      numero: string;
      referencia: string;
      qtd: number;
    }>`
      select date, station, side, problem, coalesce(outro, '') as outro, numero, referencia, count(*)::int as qtd
      from apontamentos
      where machine = ${data.machine}
        and date >= ${data.desde}
        and date <= ${data.ate}
        and (${data.turno} = '24' or turno = ${data.turno})
        and (${data.estacao} = 0 or station = ${data.estacao})
        and (${data.lado} = '' or side = ${data.lado})
        and (${data.problema} = '' or problem = ${data.problema})
      group by date, station, side, problem, outro, numero, referencia
    `;
    const porDia = new Map<string, Map<string, number>>();
    const porMotivo = new Map<string, Map<string, number>>();
    for (const row of rows) {
      if (numeroLimpo(String(row.numero ?? "")) !== data.numero) continue;
      if (referenciaLimpa(String(row.referencia ?? "")) !== data.referencia) continue;
      const date = String(row.date).slice(0, 10);
      const grupos = porDia.get(date) ?? new Map<string, number>();
      const chave = `${row.station}|${row.side}|${row.outro ?? ""}`;
      grupos.set(chave, (grupos.get(chave) ?? 0) + Number(row.qtd));
      const motivosDia = porMotivo.get(date) ?? new Map<string, number>();
      motivosDia.set(row.problem, (motivosDia.get(row.problem) ?? 0) + Number(row.qtd));
      porDia.set(date, grupos);
      porMotivo.set(date, motivosDia);
    }
    return {
      dias: [...porDia.entries()].map(([date, grupos]) => {
        let solas = 0;
        for (const qtd of grupos.values()) solas += qtd;
        const pares = solas <= 0 ? 0 : Math.ceil(solas / 2);
        const motivos = [...(porMotivo.get(date) ?? new Map<string, number>()).entries()]
          .map(([id, solas]) => ({ nome: problemName(id), pares: solas <= 0 ? 0 : Math.ceil(solas / 2) }))
          .filter((item) => item.pares > 0)
          .sort((a, b) => b.pares - a.pares || a.nome.localeCompare(b.nome, "pt-BR"));
        return { date, pares, motivos };
      }),
    };
  });

function intervaloDias(desde: string, ate: string): string[] {
  const [year, month, day] = desde.split("-").map(Number);
  if (!year || !month || !day) return [ate];
  const cursor = new Date(Date.UTC(year, month - 1, day));
  const dias: string[] = [];
  for (let index = 0; index < 31; index += 1) {
    const mes = String(cursor.getUTCMonth() + 1).padStart(2, "0");
    const dia = String(cursor.getUTCDate()).padStart(2, "0");
    const iso = `${cursor.getUTCFullYear()}-${mes}-${dia}`;
    dias.push(iso);
    if (iso >= ate) break;
    cursor.setUTCDate(cursor.getUTCDate() + 1);
  }
  return dias;
}
