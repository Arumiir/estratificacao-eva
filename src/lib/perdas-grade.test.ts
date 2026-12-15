import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { gradeVisivel, guardarCorte, stationKey, type OutroMatriz, type StationConfig } from "./perdas.ts";

const vazio = (): StationConfig => ({ ambos: false, numero: "", referencia: "", esq: { numero: "", referencia: "" }, dir: { numero: "", referencia: "" } });

function grade(numero: string, salvoEm: number, turno?: "1" | "2" | "3"): StationConfig {
  return { ...vazio(), esq: { numero, referencia: "1" }, salvoEm, ...(turno ? { turno } : {}) };
}

function troca(turno: "1" | "2" | "3", numero: string, salvoEm: number, date = "2026-12-15"): OutroMatriz {
  return { id: `${turno}-${salvoEm}`, date, turno, machine: "SIE01", station: 1, ambos: false, side: "esq", numero, referencia: "2", salvoEm };
}

describe("grade do turno", () => {
  it("deixa a troca embaixo no turno que fez e coloca na estação no seguinte", () => {
    const stations = { [stationKey("SIE01", 1)]: grade("33/34", 10, "1") };
    const outros = [troca("1", "38", 20)];
    const primeiro = gradeVisivel(stations, outros, "2026-12-15", "1");
    const segundo = gradeVisivel(stations, outros, "2026-12-15", "2");
    assert.equal(primeiro[stationKey("SIE01", 1)]?.esq.numero, "33/34");
    assert.equal(segundo[stationKey("SIE01", 1)]?.esq.numero, "38");
  });

  it("o turno seguinte fica só com a última troca", () => {
    const stations = { [stationKey("SIE01", 1)]: grade("33/34", 10, "1") };
    const outros = [troca("1", "38", 20), troca("1", "39/40", 30)];
    const segundo = gradeVisivel(stations, outros, "2026-12-15", "2");
    assert.equal(segundo[stationKey("SIE01", 1)]?.esq.numero, "39/40");
  });

  it("o primeiro do dia seguinte recebe a grade e a troca do terceiro", () => {
    const ontem = { [stationKey("SIE01", 1)]: grade("35", 10, "1") };
    const outros = [troca("3", "41", 40, "2026-12-14")];
    const hoje = gradeVisivel({}, [], "2026-12-15", "1", [{ date: "2026-12-14", stations: ontem, outros }]);
    assert.equal(hoje[stationKey("SIE01", 1)]?.esq.numero, "41");
  });

  it("uma grade salva depois não apaga a visão do turno anterior", () => {
    const previa = grade("33/34", 10, "1");
    const salva = guardarCorte(previa, "2", grade("36", 50, "2"), 50);
    const stations = { [stationKey("SIE01", 1)]: salva };
    const primeiro = gradeVisivel(stations, [], "2026-12-15", "1");
    const terceiro = gradeVisivel(stations, [], "2026-12-15", "3");
    assert.equal(primeiro[stationKey("SIE01", 1)]?.esq.numero, "33/34");
    assert.equal(terceiro[stationKey("SIE01", 1)]?.esq.numero, "36");
  });
});
