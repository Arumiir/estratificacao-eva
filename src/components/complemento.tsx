import { useEffect, useState } from "react";
import { maquinasDoFiltro, NUMEROS_MATRIZ, type MachineId } from "@/lib/perdas";
import { lerCatalogoLocal, rotuloProduto, type ProdutoCatalogo } from "@/lib/catalogo-sync";
import { type HorasDia, type NumeroSync, type ProgramaSync } from "@/lib/horas-sync";
import { CampoNumero } from "@/components/teclado";

function parseNum(valor: string) {
  return valor ? parseFloat(valor.replace(",", ".")) || 0 : 0;
}

function chave(valor: string) {
  return valor.trim().toLocaleLowerCase("pt-BR").normalize("NFD").replace(/\p{M}/gu, "");
}

function ordemNumero(numero: string) {
  const indice = NUMEROS_MATRIZ.indexOf(numero as (typeof NUMEROS_MATRIZ)[number]);
  return indice < 0 ? 999 : indice;
}

function paresAInjetar(numero: NumeroSync) {
  const total = parseNum(numero.totalPares);
  const cheia = parseNum(numero.paresCheia);
  if (!(total > 0)) return 0;
  if (!(cheia > 0)) {
    return numero.caixas.some((caixa) => caixa.destino) ? 0 : total;
  }
  const qtdCheias = Math.floor(total / cheia);
  const ultima = Math.round((total % cheia) * 1000) / 1000;
  const totalCaixas = qtdCheias + (ultima > 0 ? 1 : 0);
  let pares = 0;
  for (let i = 0; i < totalCaixas; i += 1) {
    if (numero.caixas[i]?.destino) continue;
    pares += i < qtdCheias ? cheia : ultima;
  }
  return pares;
}

function paresDoPrograma(programa: ProgramaSync) {
  return programa.numeros.reduce((total, numero) => total + paresAInjetar(numero), 0);
}

function quilos(pares: number, kgPar: number) {
  return Math.round(pares * kgPar * 1000) / 1000;
}

function textoKg(valor: number) {
  if (!Number.isFinite(valor)) return "—";
  const abs = Math.abs(valor);
  const casasDe = (numero: number) => (numero >= 1 ? Math.max(0, 4 - Math.floor(numero).toString().length) : 3);
  let casas = casasDe(abs);
  let arred = Math.round((abs + Number.EPSILON) * 10 ** casas) / 10 ** casas;
  const casasNovas = casasDe(arred);
  if (casasNovas !== casas) {
    casas = casasNovas;
    arred = Math.round((abs + Number.EPSILON) * 10 ** casas) / 10 ** casas;
  }
  const inteiro = Math.abs(arred - Math.round(arred)) < 1e-9;
  const texto = arred.toLocaleString("pt-BR", {
    minimumFractionDigits: inteiro ? 0 : casas,
    maximumFractionDigits: inteiro ? 0 : casas,
  });
  return valor < 0 ? `-${texto}` : texto;
}

function pesoDaCor(produto: ProdutoCatalogo | undefined, cor: string, numero: string) {
  const cadastrada = produto?.cores.find((item) => chave(item.nome) === chave(cor));
  if (!cadastrada) return null;
  const peso = cadastrada.pesos.find((item) => item.numero === numero);
  const kg = peso ? parseNum(peso.kg) : 0;
  return kg > 0 ? kg : null;
}

function maquinasVisiveis(modelos: readonly MachineId[]) {
  const todas = maquinasDoFiltro(modelos);
  try {
    const bruto = localStorage.getItem("eva-horas-visiveis");
    if (!bruto) return todas;
    const lista = JSON.parse(bruto);
    if (!Array.isArray(lista)) return todas;
    return todas.filter((id) => lista.includes(id));
  } catch {
    return todas;
  }
}

type ItemProg = { chave: string; maquina: string; programa: ProgramaSync };

function listaProgramas(horas: HorasDia | null, grade: MachineId[]) {
  const lista: ItemProg[] = [];
  for (const id of grade) {
    const maquina = horas?.maquinas.find((item) => item.id === id);
    for (const programa of maquina?.programas ?? []) {
      lista.push({ chave: `${id}:${programa.id}`, maquina: id, programa });
    }
  }
  return lista;
}

function grupoDe(item: ItemProg) {
  if (!item.programa.produtoId || !item.programa.cor.trim()) return "";
  return `${item.programa.produtoId}|${chave(item.programa.cor)}`;
}

function linhasDos(programas: ProgramaSync[], produto: ProdutoCatalogo | undefined, cor: string) {
  const pares = new Map<string, number>();
  for (const programa of programas) {
    for (const numero of programa.numeros) {
      const falta = paresAInjetar(numero);
      if (falta > 0) pares.set(numero.numero, (pares.get(numero.numero) ?? 0) + falta);
    }
  }
  return [...pares.entries()]
    .map(([numero, quantidade]) => {
      const kgPar = produto && cor ? pesoDaCor(produto, cor, numero) : null;
      return { numero, pares: quantidade, kgPar, kg: kgPar != null ? quilos(quantidade, kgPar) : null };
    })
    .sort((a, b) => ordemNumero(a.numero) - ordemNumero(b.numero));
}

function IconeJuncao({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={className} fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M4 7h6.2a3 3 0 0 1 2.4 1.2L16 12" />
      <path d="M4 17h6.2a3 3 0 0 0 2.4-1.2L16 12" />
      <path d="M16 12h4" />
    </svg>
  );
}

export function Complemento({
  horas,
  modelos,
  aoVoltar,
}: {
  horas: HorasDia | null;
  modelos: readonly MachineId[];
  aoVoltar: { current: (() => boolean) | null };
}) {
  const [maquinaId, setMaquinaId] = useState<string | null>(null);
  const [programaId, setProgramaId] = useState<string | null>(null);
  const [percentual, setPercentual] = useState("");
  const [juncao, setJuncao] = useState<"off" | "escolher" | "calculo">("off");
  const [juntos, setJuntos] = useState<string[]>([]);
  const [aviso, setAviso] = useState("");
  const catalogo = lerCatalogoLocal();
  const grade = maquinasVisiveis(modelos);
  const programas = listaProgramas(horas, grade);
  const maquina = (horas?.maquinas ?? []).find((item) => item.id === maquinaId) ?? null;
  const programa = maquina?.programas.find((item) => item.id === programaId) ?? null;
  const escolhidos = programas.filter((item) => juntos.includes(item.chave));

  aoVoltar.current = () => {
    if (juncao === "calculo") {
      setJuncao("escolher");
      setPercentual("");
      return true;
    }
    if (juncao === "escolher") {
      setJuncao("off");
      setJuntos([]);
      setAviso("");
      return true;
    }
    if (programaId) {
      setProgramaId(null);
      setPercentual("");
      return true;
    }
    if (maquinaId) {
      setMaquinaId(null);
      return true;
    }
    return false;
  };
  useEffect(() => {
    return () => {
      aoVoltar.current = null;
    };
  }, [aoVoltar]);

  const referencia = escolhidos[0] ? grupoDe(escolhidos[0]) : "";

  return (
    <div className="m-auto flex h-full min-h-0 w-full max-w-3xl flex-col rounded-[1.75rem] border border-line bg-surface px-4 py-5 shadow-[0_4px_14px_rgba(29,42,58,0.10)] lg:max-w-5xl lg:py-4">
      {juncao === "calculo" && escolhidos.length > 0 ? (
        <Detalhe
          titulo={escolhidos[0]?.programa.cor || "Junção"}
          subtitulo={escolhidos.map((item) => item.programa.nome).join(" · ")}
          programas={escolhidos.map((item) => item.programa)}
          produto={catalogo.produtos.find((item) => item.id === escolhidos[0]?.programa.produtoId)}
          cor={escolhidos[0]?.programa.cor || ""}
          percentual={percentual}
          onPercentual={setPercentual}
        />
      ) : juncao === "escolher" ? (
        <>
          <div className="mx-auto w-fit shrink-0">
            <h2 className="text-center font-display text-4xl leading-none text-accent lg:text-3xl">Juntar</h2>
            <div className="mt-2 h-px w-full bg-hair" />
          </div>
          <div className="mt-4 min-h-0 flex-1 overflow-y-auto">
            {programas.filter((item) => item.maquina === maquinaId).length === 0 ? (
              <p className="py-8 text-center text-sm text-muted">Nenhum programa.</p>
            ) : (
              <div className="grid gap-2">
                {programas.filter((item) => item.maquina === maquinaId).map((item) => {
                  const grupo = grupoDe(item);
                  const ligado = juntos.includes(item.chave);
                  const pode = Boolean(grupo) && (!referencia || grupo === referencia);
                  return (
                    <button
                      key={item.chave}
                      type="button"
                      disabled={!pode}
                      onClick={() => {
                        setAviso("");
                        setJuntos(ligado ? juntos.filter((id) => id !== item.chave) : [...juntos, item.chave]);
                      }}
                      className={`rounded-2xl border px-3 py-3 text-left ${ligado ? "border-accent bg-accent-soft" : "border-line bg-surface"} ${pode ? "" : "opacity-40"}`}
                    >
                      <span className="block font-display text-2xl leading-none">{item.programa.nome}{item.programa.documento ? ` · ${item.programa.documento}` : ""}</span>
                      <span className="mt-1 block text-sm text-muted">{item.programa.cor || "sem cor"} · {paresDoPrograma(item.programa)} pares</span>
                    </button>
                  );
                })}
              </div>
            )}
          </div>
          {aviso ? <p className="mt-3 shrink-0 text-sm font-semibold text-no">{aviso}</p> : null}
          <button
            type="button"
            onClick={() => {
              if (escolhidos.length < 2) {
                setAviso("Escolha pelo menos dois da mesma cor.");
                return;
              }
              setAviso("");
              setPercentual("");
              setJuncao("calculo");
            }}
            className="mt-4 h-12 w-full shrink-0 rounded-2xl bg-ok font-semibold text-ok-ink"
          >
            Calcular
          </button>
        </>
      ) : !maquinaId ? (
        <>
          <div className="mx-auto w-fit shrink-0">
            <h2 className="text-center font-display text-4xl leading-none text-accent lg:text-3xl">Complemento</h2>
            <div className="mt-2 h-px w-full bg-hair" />
          </div>
          <div className="mt-4 min-h-0 flex-1 overflow-y-auto">
            {grade.length === 0 ? (
              <p className="py-8 text-center text-sm text-muted">Nenhuma máquina visível.</p>
            ) : (
              <div className="grid grid-cols-2 gap-2 lg:grid-cols-3">
                {grade.map((id) => {
                  const item = horas?.maquinas.find((maquinaItem) => maquinaItem.id === id);
                  const pares = (item?.programas ?? []).reduce((total, atual) => total + paresDoPrograma(atual), 0);
                  return (
                    <button
                      key={id}
                      type="button"
                      onClick={() => {
                        setProgramaId(null);
                        setPercentual("");
                        setMaquinaId(id);
                      }}
                      className="rounded-2xl border border-rule bg-miolo px-2 py-3 text-left shadow-[0_4px_14px_rgba(29,42,58,0.10)]"
                    >
                      <span className="mx-auto block w-fit">
                        <span className="block text-center font-display text-2xl leading-none">{id}</span>
                        <span className="mt-2 block h-px w-full bg-hair" />
                      </span>
                      <span className="mt-3 block text-center text-[11px] font-semibold text-muted">A injetar</span>
                      <span className="mt-1 block text-center font-display text-2xl leading-none tabular-nums">{pares} pares</span>
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        </>
      ) : !programa ? (
        <>
          <div className="relative shrink-0">
            <button
              type="button"
              aria-label="Juntar programas"
              onClick={() => {
                setJuntos([]);
                setAviso("");
                setPercentual("");
                setJuncao("escolher");
              }}
              className="absolute right-0 top-0 grid size-10 place-items-center rounded-xl text-accent"
            >
              <IconeJuncao className="size-6" />
            </button>
            <div className="mx-auto w-fit">
              <h2 className="text-center font-display text-4xl leading-none text-accent lg:text-3xl">{maquinaId}</h2>
              <div className="mt-2 h-px w-full bg-hair" />
            </div>
          </div>
          <div className="mt-4 min-h-0 flex-1 overflow-y-auto">
            {(maquina?.programas.length ?? 0) === 0 ? (
              <p className="py-8 text-center text-sm text-muted">Nenhum programa.</p>
            ) : (
              <div className="grid gap-2">
                {[...(maquina?.programas ?? [])]
                  .sort((a, b) => a.ordem - b.ordem || a.nome.localeCompare(b.nome))
                  .map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => {
                        setPercentual("");
                        setProgramaId(item.id);
                      }}
                      className="rounded-2xl border border-line bg-surface px-3 py-3 text-left shadow-sm"
                    >
                      <span className="block font-display text-2xl leading-none">{item.nome}{item.documento ? ` · ${item.documento}` : ""}</span>
                      <span className="mt-1 flex items-baseline justify-between gap-3 text-sm text-muted">
                        <span>({item.cor || "—"})</span>
                        <span className="shrink-0 tabular-nums">{paresDoPrograma(item)} pares</span>
                      </span>
                    </button>
                  ))}
              </div>
            )}
          </div>
        </>
      ) : (
        <Detalhe
          titulo={`${programa.nome}${programa.documento ? ` · ${programa.documento}` : ""}`}
          subtitulo={programa.cor || "—"}
          programas={[programa]}
          produto={catalogo.produtos.find((item) => item.id === programa.produtoId)}
          cor={programa.cor}
          percentual={percentual}
          onPercentual={setPercentual}
        />
      )}
    </div>
  );
}

function Detalhe({
  titulo,
  subtitulo,
  programas,
  produto,
  cor,
  percentual,
  onPercentual,
}: {
  titulo: string;
  subtitulo: string;
  programas: ProgramaSync[];
  produto: ProdutoCatalogo | undefined;
  cor: string;
  percentual: string;
  onPercentual: (valor: string) => void;
}) {
  const corCadastrada = produto?.cores.some((item) => chave(item.nome) === chave(cor)) ?? false;
  const linhas = linhasDos(programas, produto, cor);
  const faltando = linhas.filter((linha) => linha.kg == null);
  const total = linhas.reduce((soma, linha) => soma + (linha.kg ?? 0), 0);
  const taxa = parseNum(percentual);
  const base = taxa > 0 ? Math.round(total * (taxa / 100) * 1000) / 1000 : 0;
  const composto = taxa > 0 ? Math.round((total - base) * 1000) / 1000 : 0;
  const pronto = faltando.length === 0 && linhas.length > 0 && taxa > 0;
  const unico = programas.length === 1 ? programas[0] : null;

  return (
    <>
      <div className="mx-auto w-fit max-w-full shrink-0">
        <h2 className="text-center font-display text-3xl leading-none text-accent lg:text-2xl">{titulo}</h2>
        <div className="mt-2 h-px w-full bg-hair" />
        <p className={programas.length > 1 ? "mt-2 text-center text-sm font-semibold leading-snug text-muted" : "mt-2 text-center font-display text-2xl leading-none"}>{subtitulo}</p>
      </div>
      <div className="mt-4 min-h-0 flex-1 overflow-y-auto">
        {unico && (!unico.produtoId || !produto) ? <p className="mb-3 text-sm font-semibold text-no">Este programa está sem produto.</p> : null}
        {unico && produto && !unico.cor ? <p className="mb-3 text-sm font-semibold text-no">O programa está sem cor.</p> : null}
        {produto && cor && !corCadastrada ? <p className="mb-3 text-sm font-semibold text-no">Cadastre a cor {cor} no produto {rotuloProduto(produto)}.</p> : null}
        {linhas.length === 0 ? <p className="text-sm text-muted">Nada para injetar.</p> : (
          <div className="grid gap-2">
            {linhas.map((linha) => (
              <div key={linha.numero} className="grid grid-cols-4 gap-1 rounded-2xl border border-line bg-miolo px-2 py-3 text-center">
                <div>
                  <p className="text-xs font-semibold text-muted">Nº</p>
                  <p className="mt-1 font-display text-xl leading-none">{linha.numero}</p>
                </div>
                <div>
                  <p className="text-xs font-semibold text-muted">Pares</p>
                  <p className="mt-1 font-display text-xl leading-none tabular-nums">{linha.pares}</p>
                </div>
                <div>
                  <p className="text-xs font-semibold text-muted">kg/par</p>
                  <p className="mt-1 font-display text-xl leading-none tabular-nums">{linha.kgPar == null ? "—" : textoKg(linha.kgPar)}</p>
                </div>
                <div>
                  <p className="text-xs font-semibold text-muted">Quilos</p>
                  <p className="mt-1 font-display text-xl leading-none tabular-nums">{linha.kg == null ? "—" : textoKg(linha.kg)}</p>
                </div>
              </div>
            ))}
          </div>
        )}
        {linhas.length > 0 ? (
          <div className="mt-3 rounded-2xl border border-line bg-miolo px-3 py-3">
            <div className="flex items-baseline justify-between gap-3">
              <p className="text-sm font-semibold">Quilos totais</p>
              <p className="font-display text-2xl leading-none tabular-nums">{faltando.length ? "—" : `${textoKg(total)} kg`}</p>
            </div>
            <label className="mt-3 block">
              <span className="mb-1 block text-sm font-semibold text-muted">Percentual da base</span>
              <CampoNumero valor={percentual} onChange={onPercentual} placeholder="70" decimal />
            </label>
            <div className="mt-3 grid grid-cols-2 gap-2">
              <div className="rounded-xl bg-surface px-3 py-3">
                <p className="text-sm font-semibold text-muted">Base</p>
                <p className="mt-1 font-display text-2xl leading-none tabular-nums">{pronto ? `${textoKg(base)} kg` : "—"}</p>
              </div>
              <div className="rounded-xl bg-surface px-3 py-3">
                <p className="text-sm font-semibold text-muted">Composto</p>
                <p className="mt-1 font-display text-2xl leading-none tabular-nums">{pronto ? `${textoKg(composto)} kg` : "—"}</p>
              </div>
            </div>
          </div>
        ) : null}
      </div>
    </>
  );
}
