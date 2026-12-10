import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { calcProgram, formatHours, type DestinoCaixa, type NumeroHora } from "./horas-calculo.ts";

function numero(
  nome: string,
  pares: number,
  cheia: number,
  padrao: number,
  marcas: DestinoCaixa[] = [],
): NumeroHora {
  return {
    numero: nome,
    totalPares: String(pares),
    paresCheia: String(cheia),
    padrao: String(padrao),
    caixas: marcas.map((destino) => ({ destino })),
  };
}

function relogio(prog: ReturnType<typeof calcProgram>) {
  return {
    hb: formatHours(prog.produzidas),
    saldo: formatHours(prog.saldo),
    atrasado: prog.atrasado?.numero ?? null,
    falta: prog.atrasado ? formatHours(prog.atrasado.restante) : null,
  };
}

const programa784 = (marcas43: DestinoCaixa[], marcas41: DestinoCaixa[] = []) =>
  calcProgram({
    numeros: [
      numero("37/38", 120, 26, 69.94),
      numero("39/40", 312, 26, 69.94),
      numero("41/42", 740, 20, 69.94, marcas41),
      numero("43/44", 510, 20, 23.31, marcas43),
    ],
  });

describe("hora baixada e saldo", () => {
  it("saldo sem caixa lida desconta só o que o outro número ainda segura", () => {
    assert.deepEqual(relogio(programa784(Array(15).fill("saldo"))), {
      hb: "00:00",
      saldo: "11:18",
      atrasado: "41/42",
      falta: "10:35",
    });
  });

  it("a verde de quem tem mais aberto entra na hora e sai do saldo", () => {
    const marcas = [...Array(14).fill("saldo"), "baixada"] as DestinoCaixa[];
    assert.deepEqual(relogio(programa784(marcas)), {
      hb: "00:52",
      saldo: "10:26",
      atrasado: "41/42",
      falta: "10:35",
    });
  });

  it("outra caixa verde de quem tem mais aberto também entra na hora", () => {
    const marcas = [...Array(13).fill("saldo"), "baixada", "baixada"] as DestinoCaixa[];
    assert.deepEqual(relogio(programa784(marcas)), {
      hb: "01:43",
      saldo: "09:35",
      atrasado: "41/42",
      falta: "10:35",
    });
  });

  it("a verde de quem está atrasado não entra na hora baixada", () => {
    assert.deepEqual(relogio(programa784(Array(15).fill("saldo"), ["baixada"])), {
      hb: "00:00",
      saldo: "11:35",
      atrasado: "41/42",
      falta: "10:18",
    });
  });

  it("total aberto de 10h menos 7h ainda por trabalhar dá 3h de saldo", () => {
    const conta = calcProgram({
      numeros: [
        numero("35", 420, 60, 60),
        numero("38", 600, 60, 60, Array(6).fill("saldo")),
      ],
    });
    assert.equal(formatHours(conta.saldo), "03:00");
    assert.equal(conta.atrasado?.numero, "35");
  });

  it("caixa verde não entra no total aberto do saldo", () => {
    const conta = calcProgram({
      numeros: [
        numero("35", 420, 60, 60),
        numero("38", 600, 60, 60, [...Array(2).fill("baixada"), ...Array(8).fill("saldo")]),
      ],
    });
    assert.equal(formatHours(conta.saldo), "01:00");
    assert.equal(conta.atrasado?.numero, "35");
  });

  it("desconta o aberto real quando o saldo não é quem segura", () => {
    const conta = calcProgram({
      numeros: [
        numero("37", 159, 159, 60),
        numero("38", 556, 20, 60, Array(28).fill("saldo")),
      ],
    });
    assert.equal(formatHours(conta.saldo), "06:37");
    assert.equal(formatHours(conta.produzidas), "00:00");
    assert.equal(conta.atrasado?.numero, "37");
  });

  it("não desconta quando o próprio saldo é quem segura", () => {
    const conta = calcProgram({
      numeros: [
        numero("37", 120, 60, 60),
        numero("38", 480, 60, 60, Array(3).fill("saldo")),
      ],
    });
    assert.equal(conta.atrasado?.numero, "38");
    assert.equal(formatHours(conta.saldo), "03:00");
  });

  it("não aponta atrasado quando as horas abertas empatam", () => {
    const conta = calcProgram({
      numeros: [numero("35", 120, 60, 60), numero("36", 120, 60, 60)],
    });
    assert.equal(conta.atrasado, null);
  });

  it("programa 654 tira a diferença do saldo e não copia o tempo do atrasado", () => {
    const conta = calcProgram({
      numeros: [
        numero("37/38", 210, 26, 69.94, Array(9).fill("baixada")),
        numero("39/40", 270, 26, 69.94, Array(11).fill("baixada")),
        numero("41/42", 250, 20, 69.94, [...Array(12).fill("baixada")]),
        numero("43/44", 204, 20, 23.31, [...Array(6).fill("saldo"), ...Array(5).fill("baixada")]),
      ],
    });
    assert.deepEqual(relogio(conta), {
      hb: "03:36",
      saldo: "05:00",
      atrasado: "41/42",
      falta: "00:09",
    });
  });

  it("número inteiro em saldo não puxa a hora verde de um número menor", () => {
    const verde = (qtd: number) => Array(qtd).fill("baixada") as DestinoCaixa[];
    const conta = calcProgram({
      numeros: [
        numero("36", 150, 20, 37.73, verde(8)),
        numero("37", 150, 20, 37.73, verde(8)),
        numero("38", 100, 18, 30.19, verde(6)),
        numero("39/40", 140, 18, 15.09, Array(8).fill("saldo")),
      ],
    });
    assert.deepEqual(relogio(conta), {
      hb: "00:00",
      saldo: "09:17",
      atrasado: null,
      falta: null,
    });
  });

  it("093 tira a diferença do 38 na hora e no saldo", () => {
    const verde = (qtd: number) => Array(qtd).fill("baixada") as DestinoCaixa[];
    const conta = calcProgram({
      numeros: [
        numero("36", 324, 20, 37.73, verde(9)),
        numero("37", 324, 20, 37.73, ["baixada", ...Array(7).fill("saldo")]),
        numero("38", 194, 18, 22.64, verde(5)),
        numero("39/40", 194, 18, 22.64, verde(5)),
      ],
    });
    assert.deepEqual(relogio(conta), {
      hb: "00:32",
      saldo: "03:27",
      atrasado: "38",
      falta: "04:36",
    });
  });

  it("dois números na mesma frente não dobram a hora baixada", () => {
    const verde = (qtd: number) => Array(qtd).fill("baixada") as DestinoCaixa[];
    const conta = calcProgram({
      numeros: [
        numero("36", 324, 20, 37.73, verde(9)),
        numero("37", 324, 20, 37.73, ["baixada", ...Array(8).fill("saldo")]),
        numero("38", 194, 18, 22.64, verde(6)),
        numero("39/40", 194, 18, 22.64, verde(5)),
      ],
    });
    assert.deepEqual(relogio(conta), {
      hb: "00:32",
      saldo: "03:27",
      atrasado: "39/40",
      falta: "04:36",
    });
  });

  it("situação 1: quem tem menos aberto não define a hora", () => {
    const conta = calcProgram({
      numeros: [
        numero("X", 10, 1, 1),
        numero("Y", 20, 1, 2, ["baixada"]),
      ],
    });
    assert.deepEqual(relogio(conta), {
      hb: "00:00",
      saldo: "00:00",
      atrasado: "X",
      falta: "10:00",
    });
  });

  it("situação 2: saldo é o aberto de A menos o aberto de B", () => {
    const conta = calcProgram({
      numeros: [
        numero("A", 10, 1, 1, Array(5).fill("saldo")),
        numero("B", 6, 1, 1),
      ],
    });
    assert.deepEqual(relogio(conta), {
      hb: "00:00",
      saldo: "04:00",
      atrasado: "B",
      falta: "06:00",
    });
  });

  it("situação 3: a hora é a verde de quem tem mais aberto e o saldo desconta", () => {
    const base = calcProgram({
      numeros: [
        numero("C", 30, 1, 1, [...Array(2).fill("baixada"), ...Array(10).fill("saldo")]),
        numero("D", 19, 1, 1),
      ],
    });
    assert.deepEqual(relogio(base), {
      hb: "02:00",
      saldo: "09:00",
      atrasado: "D",
      falta: "19:00",
    });
    const maisUmaNoC = calcProgram({
      numeros: [
        numero("C", 30, 1, 1, [...Array(3).fill("baixada"), ...Array(10).fill("saldo")]),
        numero("D", 19, 1, 1),
      ],
    });
    assert.deepEqual(relogio(maisUmaNoC), {
      hb: "03:00",
      saldo: "08:00",
      atrasado: "D",
      falta: "19:00",
    });
    const marcaD = calcProgram({
      numeros: [
        numero("C", 30, 1, 1, [...Array(2).fill("baixada"), ...Array(10).fill("saldo")]),
        numero("D", 19, 1, 1, ["baixada"]),
      ],
    });
    assert.deepEqual(relogio(marcaD), {
      hb: "02:00",
      saldo: "10:00",
      atrasado: null,
      falta: null,
    });
    const cAtrasado = calcProgram({
      numeros: [
        numero("C", 30, 1, 1, [...Array(10).fill("saldo")]),
        numero("D", 19, 1, 1),
      ],
    });
    assert.equal(formatHours(cAtrasado.saldo), "10:00");
    assert.equal(cAtrasado.atrasado?.numero, "C");
    const cBaixou = calcProgram({
      numeros: [
        numero("C", 30, 1, 1, ["baixada", ...Array(10).fill("saldo")]),
        numero("D", 19, 1, 1),
      ],
    });
    assert.equal(formatHours(cBaixou.produzidas), "01:00");
    assert.equal(formatHours(cBaixou.saldo), "10:00");
  });

  it("programa fechado usa a maior hora, não a menor", () => {
    const conta = calcProgram({
      numeros: [
        numero("X", 90, 20, 37.73, Array(5).fill("baixada")),
        numero("Y", 30, 20, 37.73, Array(2).fill("baixada")),
      ],
    });
    assert.deepEqual(relogio(conta), {
      hb: "02:23",
      saldo: "00:00",
      atrasado: null,
      falta: null,
    });
  });

  it("a hora baixada é a maior hora menos a maior hora ainda aberta", () => {
    const conta = calcProgram({
      numeros: [
        numero("X", 10, 1, 1, Array(5).fill("baixada")),
        numero("Y", 9, 1, 1),
      ],
    });
    assert.deepEqual(relogio(conta), {
      hb: "01:00",
      saldo: "00:00",
      atrasado: "Y",
      falta: "09:00",
    });
  });

  it("552 tira 02:59 do 37 pelos 01:28 do 38", () => {
    const conta = calcProgram({
      numeros: [
        numero("35", 56, 30, 32.88, ["baixada"]),
        numero("37", 98, 26, 32.88, Array(3).fill("baixada")),
        numero("38", 48, 26, 32.88),
      ],
    });
    assert.equal(formatHours(conta.produzidas), "01:31");
    assert.equal(conta.atrasado?.numero, "38");
  });

  it("a máquina soma a hora e o saldo de cada programa", () => {
    const programas = [
      { hb: 1.5, sd: 2 },
      { hb: 2, sd: 0 },
      { hb: 5, sd: 3 },
    ];
    const total = programas.reduce((soma, item) => ({ hb: soma.hb + item.hb, sd: soma.sd + item.sd }), { hb: 0, sd: 0 });
    assert.equal(formatHours(total.hb), "08:30");
    assert.equal(formatHours(total.sd), "05:00");
  });
});
