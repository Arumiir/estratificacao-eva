import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { lerCatalogo, rotuloProduto } from "./catalogo-sync.ts";

describe("produto", () => {
  it("guarda o nome e separa o padrão convertido em versões", () => {
    const catalogo = lerCatalogo({
      produtos: [{
        id: "1",
        codigo: "12345",
        nome: "Chinelo",
        em: 1,
        valores: [
          { qtd: 1, padrao: "37.73" },
          { qtd: 1, padrao: "32.88", versao: 2, apelido: "Novo" },
        ],
        caixas: [],
        cores: [],
      }],
    });
    const produto = catalogo?.produtos[0];
    assert.equal(rotuloProduto(produto!), "12345 · Chinelo");
    assert.deepEqual(produto?.valores.map((item) => item.versao), [1, 2]);
    assert.equal(produto?.valores[1]?.apelido, "Novo");
  });

  it("produto antigo sem nome continua só com o código", () => {
    const catalogo = lerCatalogo({
      produtos: [{ id: "2", codigo: "99", em: 1, valores: [{ qtd: 3, padrao: "15,09" }], caixas: [], cores: [] }],
    });
    assert.equal(rotuloProduto(catalogo!.produtos[0]), "99");
    assert.equal(catalogo!.produtos[0].valores[0].versao, 1);
    assert.equal(catalogo!.produtos[0].valores[0].padrao, "15.09");
  });
});
