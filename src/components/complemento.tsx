import { useEffect, useState } from "react";
import { NUMEROS_MATRIZ } from "@/lib/perdas";
import { lerCatalogoLocal, type ProdutoCatalogo } from "@/lib/catalogo-sync";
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

function quilos(pares: number, kgPar: number) {
  return Math.round(pares * kgPar * 1000) / 1000;
}

function textoKg(valor: number) {
  return valor.toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 3 });
}

function pesoDaCor(produto: ProdutoCatalogo | undefined, cor: string, numero: string) {
  const cadastrada = produto?.cores.find((item) => chave(item.nome) === chave(cor));
  if (!cadastrada) return null;
  const peso = cadastrada.pesos.find((item) => item.numero === numero);
  const kg = peso ? parseNum(peso.kg) : 0;
  return kg > 0 ? kg : null;
}

export function Complemento({
  horas,
  aoVoltar,
}: {
  horas: HorasDia | null;
  aoVoltar: { current: (() => boolean) | null };
}) {
  const [escolha, setEscolha] = useState<{ maquina: string; programa: string } | null>(null);
  const [percentual, setPercentual] = useState("");
  const catalogo = lerCatalogoLocal();

  aoVoltar.current = () => {
    if (!escolha) return false;
    setEscolha(null);
    setPercentual("");
    return true;
  };
  useEffect(() => {
    return () => {
      aoVoltar.current = null;
    };
  }, [aoVoltar]);

  const programas = (horas?.maquinas ?? []).flatMap((maquina) =>
    maquina.programas.map((programa) => ({ maquina: maquina.id, programa })),
  );

  const atual = programas.find((item) => item.maquina === escolha?.maquina && item.programa.id === escolha?.programa) ?? null;

  return (
    <div className="m-auto flex h-full min-h-0 w-full max-w-3xl flex-col rounded-[1.75rem] border border-line bg-surface px-4 py-5 shadow-[0_4px_14px_rgba(29,42,58,0.10)]">
      <h2 className="shrink-0 text-center font-display text-4xl leading-none text-accent">Complemento</h2>
      {atual ? <Detalhe programa={atual.programa} maquina={atual.maquina} produtos={catalogo.produtos} percentual={percentual} onPercentual={setPercentual} /> : (
        <div className="mt-4 flex min-h-0 flex-1 flex-col rounded-2xl border border-rule bg-miolo p-3">
          <div className="min-h-0 flex-1 overflow-y-auto">
            {programas.length === 0 ? (
              <p className="text-sm text-muted">Nenhum programa nas horas.</p>
            ) : (
              <div className="grid gap-2">
                {programas.map(({ maquina, programa }) => {
                  const pares = programa.numeros.reduce((total, numero) => total + paresAInjetar(numero), 0);
                  return (
                    <button
                      key={`${maquina}-${programa.id}`}
                      type="button"
                      onClick={() => {
                        setPercentual("");
                        setEscolha({ maquina, programa: programa.id });
                      }}
                      className="rounded-2xl border border-line bg-surface px-3 py-3 text-left"
                    >
                      <span className="block font-display text-2xl leading-none">{programa.nome}{programa.documento ? ` · ${programa.documento}` : ""}</span>
                      <span className="mt-1 block text-sm text-muted">{maquina}{programa.cor ? ` · ${programa.cor}` : ""} · {pares} pares</span>
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

function Detalhe({
  programa,
  maquina,
  produtos,
  percentual,
  onPercentual,
}: {
  programa: ProgramaSync;
  maquina: string;
  produtos: ProdutoCatalogo[];
  percentual: string;
  onPercentual: (valor: string) => void;
}) {
  const produto = produtos.find((item) => item.id === programa.produtoId);
  const corCadastrada = produto?.cores.some((item) => chave(item.nome) === chave(programa.cor)) ?? false;
  const linhas = programa.numeros
    .map((numero) => {
      const pares = paresAInjetar(numero);
      const kgPar = produto && programa.cor ? pesoDaCor(produto, programa.cor, numero.numero) : null;
      return { numero: numero.numero, pares, kgPar, kg: kgPar != null ? quilos(pares, kgPar) : null };
    })
    .filter((linha) => linha.pares > 0)
    .sort((a, b) => ordemNumero(a.numero) - ordemNumero(b.numero));
  const faltando = linhas.filter((linha) => linha.kg == null);
  const total = linhas.reduce((soma, linha) => soma + (linha.kg ?? 0), 0);
  const taxa = parseNum(percentual);
  const base = taxa > 0 ? Math.round(total * (taxa / 100) * 1000) / 1000 : 0;
  const composto = taxa > 0 ? Math.round((total - base) * 1000) / 1000 : 0;
  const pronto = faltando.length === 0 && linhas.length > 0 && taxa > 0;

  return (
    <div className="mt-4 flex min-h-0 flex-1 flex-col rounded-2xl border border-rule bg-miolo p-3">
      <div className="shrink-0 text-center">
        <p className="font-display text-2xl leading-none">{programa.nome}{programa.documento ? ` · ${programa.documento}` : ""}</p>
        <p className="mt-1 text-sm text-muted">{maquina}{programa.cor ? ` · ${programa.cor}` : ""}{produto ? ` · ${produto.codigo}` : ""}</p>
      </div>
      <div className="mt-3 min-h-0 flex-1 overflow-y-auto">
        {!programa.produtoId || !produto ? <p className="text-sm font-semibold text-no">Este programa está sem produto.</p> : null}
        {produto && !programa.cor ? <p className="text-sm font-semibold text-no">O programa está sem cor.</p> : null}
        {produto && programa.cor && !corCadastrada ? <p className="text-sm font-semibold text-no">Cadastre a cor {programa.cor} no produto {produto.codigo}.</p> : null}
        {linhas.length === 0 ? <p className="mt-3 text-sm text-muted">Nada para injetar.</p> : (
          <div className="grid gap-2">
            {linhas.map((linha) => (
              <div key={linha.numero} className="rounded-2xl border border-line bg-surface px-3 py-3">
                <div className="flex items-baseline justify-between gap-3">
                  <p className="font-display text-2xl leading-none">Nº {linha.numero}</p>
                  <p className="font-display text-2xl leading-none tabular-nums">{linha.kg == null ? "—" : `${textoKg(linha.kg)} kg`}</p>
                </div>
                <p className="mt-1 text-sm text-muted">{linha.pares} pares{linha.kgPar == null ? " · sem kg/par" : ` · ${textoKg(linha.kgPar)} kg/par`}</p>
              </div>
            ))}
          </div>
        )}
        {linhas.length > 0 ? (
          <div className="mt-3 rounded-2xl border border-line bg-surface px-3 py-3">
            <div className="flex items-baseline justify-between gap-3">
              <p className="text-sm font-semibold">Total</p>
              <p className="font-display text-2xl leading-none tabular-nums">{faltando.length ? "—" : `${textoKg(total)} kg`}</p>
            </div>
            <label className="mt-3 block">
              <span className="mb-1 block text-sm font-semibold text-muted">Percentual da base</span>
              <CampoNumero valor={percentual} onChange={onPercentual} placeholder="70" decimal />
            </label>
            <div className="mt-3 grid grid-cols-2 gap-2">
              <div className="rounded-xl bg-miolo px-3 py-3">
                <p className="text-sm font-semibold text-muted">Base</p>
                <p className="mt-1 font-display text-2xl leading-none tabular-nums">{pronto ? `${textoKg(base)} kg` : "—"}</p>
              </div>
              <div className="rounded-xl bg-miolo px-3 py-3">
                <p className="text-sm font-semibold text-muted">Composto</p>
                <p className="mt-1 font-display text-2xl leading-none tabular-nums">{pronto ? `${textoKg(composto)} kg` : "—"}</p>
              </div>
            </div>
          </div>
        ) : null}
      </div>
    </div>
  );
}
