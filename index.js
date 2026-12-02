require("dotenv").config({ quiet: true });

const express = require("express");
const { createClient } = require("@supabase/supabase-js");

const { SUPABASE_URL, SUPABASE_KEY } = process.env;

if (!SUPABASE_URL || !SUPABASE_KEY) {
  console.error("Defina SUPABASE_URL e SUPABASE_KEY no arquivo .env (veja .env.example).");
  process.exit(1);
}

const supabase = createClient(SUPABASE_URL, SUPABASE_KEY, {
  auth: { persistSession: false, autoRefreshToken: false },
});

const app = express();
const PORTA = process.env.PORT || 3000;
const SERVICO = "financas-claudia";
const VERSAO = "1.0.0";

// GET /transacoes devolve sempre os lançamentos deste usuário (a Cláudia).
const USUARIO_TRANSACOES = 1;
// O formulário do Tally não informa conta nem categoria; todo lançamento vai para estas.
// Padrão (da Cláudia): conta 1, categoria 1 (Mercado) para saída e 13 (Salario) para entrada.
// Troque por TALLY_CONTA_ID, TALLY_CATEGORIA_ID e TALLY_CATEGORIA_ENTRADA_ID.
const TALLY_CONTA_ID = Number(process.env.TALLY_CONTA_ID) || 1;
const TALLY_CATEGORIA_ID = Number(process.env.TALLY_CATEGORIA_ID) || 1;
const TALLY_CATEGORIA_ENTRADA_ID = Number(process.env.TALLY_CATEGORIA_ENTRADA_ID) || 13;
// O Supabase devolve no máximo 1000 linhas por consulta; lemos o mês em páginas.
const TAMANHO_PAGINA = 1000;
// Formato estrito AAAA-MM, de 1900 a 2999 (mês 01 a 12).
const MES_VALIDO = /^(19|2\d)\d{2}-(0[1-9]|1[0-2])$/;

app.use(express.json());

app.get("/health", (req, res) => {
  res.status(200).json({ servico: SERVICO, versao: VERSAO });
});

app.get("/status", (req, res) => {
  res.status(200).json({ servico: SERVICO, versao: VERSAO, hora: new Date().toISOString() });
});

// Data no formato YYYY-MM-DD e que exista de verdade (rejeita 2026-02-31).
function dataValida(data) {
  if (typeof data !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(data)) return false;
  const d = new Date(`${data}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === data;
}

function idValido(id) {
  return Number.isSafeInteger(id) && id > 0;
}

// Início do mês e início do mês seguinte, só com texto (sem Date, sem fuso horário).
function periodoDoMes(mes) {
  const [ano, numero] = mes.split("-").map(Number);
  const seguinte = numero === 12 ? `${ano + 1}-01-01` : `${ano}-${String(numero + 1).padStart(2, "0")}-01`;
  return { inicio: `${mes}-01`, fim: seguinte };
}

app.get("/transacoes", async (req, res) => {
  const { mes } = req.query;

  // Ausente, repetido (?mes=a&mes=b chega como lista) ou fora do formato: 400.
  if (typeof mes !== "string" || !MES_VALIDO.test(mes)) {
    return res.status(400).json({ erro: "mes_invalido" });
  }

  const { inicio, fim } = periodoDoMes(mes);
  const lancamentos = [];

  for (let de = 0; ; de += TAMANHO_PAGINA) {
    const { data, error } = await supabase
      .from("lancamentos")
      .select("lancamento_id, conta_id, categoria_id, tipo, valor, data_lancamento, descricao")
      .eq("usuario_id", USUARIO_TRANSACOES)
      .gte("data_lancamento", inicio)
      .lt("data_lancamento", fim)
      .order("data_lancamento", { ascending: false })
      .order("lancamento_id", { ascending: false })
      .range(de, de + TAMANHO_PAGINA - 1);

    if (error) {
      // O detalhe fica só no log, para não expor a estrutura do banco a quem chama.
      console.error("Erro do Supabase:", error.code, error.message);
      return res.status(500).json({ erro: "erro_ao_consultar" });
    }

    lancamentos.push(...data);
    if (data.length < TAMANHO_PAGINA) break;
  }

  // Soma em centavos (inteiros) para não acumular erro de arredondamento.
  const centavos = { entrada: 0, saida: 0 };
  for (const l of lancamentos) {
    if (l.tipo in centavos) centavos[l.tipo] += Math.round(Number(l.valor) * 100);
  }
  const emReais = (c) => Number((c / 100).toFixed(2));

  res.set("Cache-Control", "no-store");
  res.status(200).json({
    mes,
    usuario_id: USUARIO_TRANSACOES,
    totais: {
      entrada: emReais(centavos.entrada),
      saida: emReais(centavos.saida),
      saldo: emReais(centavos.entrada - centavos.saida),
    },
    quantidade: lancamentos.length,
    lancamentos,
  });
});

app.post("/lancamentos", async (req, res) => {
  const { usuario_id, conta_id, categoria_id, tipo, valor, data_lancamento, descricao } = req.body || {};

  // Aceita apenas número ou texto numérico (ex.: "89.05"); rejeita true, null, [], {} etc.
  const valido = typeof valor === "number" || (typeof valor === "string" && valor.trim() !== "");
  const numero = valido ? Number(valor) : NaN;

  if (!Number.isFinite(numero) || numero <= 0) {
    return res.status(400).json({ erro: "valor_invalido" });
  }

  const campos = [];
  if (!idValido(usuario_id)) campos.push("usuario_id");
  if (!idValido(conta_id)) campos.push("conta_id");
  if (!idValido(categoria_id)) campos.push("categoria_id");
  if (tipo !== "entrada" && tipo !== "saida") campos.push("tipo");
  if (!dataValida(data_lancamento)) campos.push("data_lancamento");
  if (typeof descricao !== "string" || descricao.trim() === "") campos.push("descricao");

  if (campos.length > 0) {
    return res.status(400).json({ erro: "campos_invalidos", campos });
  }

  // Só as colunas listadas são gravadas; lancamento_id é gerado pelo banco.
  const { data, error } = await supabase
    .from("lancamentos")
    .insert({ usuario_id, conta_id, categoria_id, tipo, valor: numero, data_lancamento, descricao })
    .select("lancamento_id")
    .single();

  if (error) {
    // O detalhe fica só no log, para não expor a estrutura do banco a quem chama.
    console.error("Erro do Supabase:", error.code, error.message);
    return res.status(500).json({ erro: "erro_ao_gravar" });
  }

  res.status(201).json({ criado: true, lancamento_id: data.lancamento_id });
});

// "1.250,80" ou "R$ 1.250,80" ou 1250.8 (número) -> 1250.8. Devolve null se não for um valor positivo.
function valorBrasileiro(valor) {
  if (typeof valor === "number") return Number.isFinite(valor) && valor > 0 ? Math.round(valor * 100) / 100 : null;
  if (typeof valor !== "string") return null;
  const texto = valor.replace(/^\s*R\$\s*/i, "").trim();
  // Milhar com ponto (opcional), vírgula decimal com até 2 casas (opcional).
  if (!/^(\d{1,3}(\.\d{3})+|\d+)(,\d{1,2})?$/.test(texto)) return null;
  const numero = Number(texto.replace(/\./g, "").replace(",", "."));
  return numero > 0 ? Math.round(numero * 100) / 100 : null;
}

// "05/05/2025" -> "2025-05-05" (aceita também "2025-05-05"). Devolve null se a data não existir.
function dataBrasileira(texto) {
  if (typeof texto !== "string") return null;
  const t = texto.trim();
  const m = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(t);
  const iso = m ? `${m[3]}-${m[2]}-${m[1]}` : t;
  return dataValida(iso) ? iso : null;
}

const semAcento = (t) => String(t ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").trim().toLowerCase();

// Rótulos conhecidos de cada campo e, quando o rótulo vem vazio (null), o tipo do campo no Tally.
const ROTULOS = {
  email: ["email", "e-mail"],
  tipo: ["tipo", "tipo de lancamento"],
  valor: ["valor"],
  data: ["data", "data do lancamento"],
  descricao: ["descricao"],
};
const CAMPO_POR_TIPO = {
  INPUT_EMAIL: "email",
  DROPDOWN: "tipo",
  MULTIPLE_CHOICE: "tipo",
  INPUT_NUMBER: "valor",
  INPUT_DATE: "data",
  INPUT_TEXT: "descricao",
  TEXTAREA: "descricao",
};

// Lista suspensa: value traz os ids marcados e o texto está em options ("Entrada", "Saída").
function valorDoCampo(f) {
  if (!Array.isArray(f.value)) return f.value;
  const opcao = (f.options || []).find((o) => o && o.id === f.value[0]);
  return opcao ? opcao.text : f.value[0];
}

// fields chega como lista [{ key, label, type, value }] (formato real do Tally) ou como objeto
// { email, valor, ... } (formato simples). Os dois viram { email, tipo, valor, data, descricao }.
function camposDoTally(fields) {
  if (!Array.isArray(fields)) return fields && typeof fields === "object" ? fields : {};
  const objeto = {};
  const usados = new Set();
  for (const passo of ["rotulo", "tipo"]) {
    for (const f of fields) {
      if (!f || usados.has(f)) continue;
      const destino =
        passo === "rotulo"
          ? Object.keys(ROTULOS).find((k) => ROTULOS[k].includes(semAcento(f.label)))
          : CAMPO_POR_TIPO[f.type];
      if (destino && !(destino in objeto)) {
        objeto[destino] = valorDoCampo(f);
        usados.add(f);
      }
    }
  }
  return objeto;
}

// "Entrada" / "Saída" -> "entrada" / "saida". Qualquer outra coisa -> null.
function tipoDoLancamento(texto) {
  const t = semAcento(texto);
  return t === "entrada" || t === "saida" ? t : null;
}

// Dia no Brasil (AAAA-MM-DD) de um instante ISO. 00:46 UTC ainda é o dia anterior em São Paulo.
function diaNoBrasil(iso) {
  const d = new Date(iso);
  if (typeof iso !== "string" || Number.isNaN(d.getTime())) return null;
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Sao_Paulo",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(d);
}

app.post("/webhooks/tally", async (req, res) => {
  const dados = (req.body && req.body.data) || {};
  const submissionId = dados.submissionId;
  const fields = camposDoTally(dados.fields);

  const email = typeof fields.email === "string" ? fields.email.trim().toLowerCase() : "";
  const valor = valorBrasileiro(fields.valor);
  const descricao = typeof fields.descricao === "string" ? fields.descricao.trim() : "";
  // Sem campo de tipo no formulário, o lançamento é uma saída.
  const tipo = fields.tipo === undefined ? "saida" : tipoDoLancamento(fields.tipo);
  // Sem campo de data no formulário, vale o dia do envio (no horário do Brasil).
  const data_lancamento =
    fields.data === undefined ? diaNoBrasil(dados.createdAt || (req.body && req.body.createdAt)) : dataBrasileira(fields.data);

  const campos = [];
  if (typeof submissionId !== "string" || submissionId.trim() === "") campos.push("submissionId");
  if (!email.includes("@")) campos.push("email");
  if (tipo === null) campos.push("tipo");
  if (valor === null) campos.push("valor");
  if (data_lancamento === null) campos.push("data");
  if (descricao === "") campos.push("descricao");

  if (campos.length > 0) {
    return res.status(400).json({ erro: "campos_invalidos", campos });
  }

  // A pessoa é identificada pelo e-mail do formulário.
  const { data: usuario, error: erroUsuario } = await supabase
    .from("usuarios")
    .select("usuario_id")
    .eq("email", email)
    .maybeSingle();

  if (erroUsuario) {
    console.error("Erro do Supabase:", erroUsuario.code, erroUsuario.message);
    return res.status(500).json({ erro: "erro_ao_gravar" });
  }
  if (!usuario) {
    return res.status(400).json({ erro: "usuario_nao_encontrado" });
  }

  // Um submissionId nunca vira dois lançamentos: o próprio banco decide, de forma atômica,
  // pelo índice único de submissao_tally. Em conflito a linha é ignorada e nada é devolvido.
  const { data, error } = await supabase
    .from("lancamentos")
    .upsert(
      {
        usuario_id: usuario.usuario_id,
        conta_id: TALLY_CONTA_ID,
        categoria_id: tipo === "entrada" ? TALLY_CATEGORIA_ENTRADA_ID : TALLY_CATEGORIA_ID,
        tipo,
        valor,
        data_lancamento,
        descricao,
        submissao_tally: submissionId.trim(),
      },
      { onConflict: "submissao_tally", ignoreDuplicates: true }
    )
    .select("lancamento_id");

  if (error) {
    console.error("Erro do Supabase:", error.code, error.message);
    return res.status(500).json({ erro: "erro_ao_gravar" });
  }

  // Nenhuma linha devolvida = o submissionId já existia (reenvio do Tally).
  if (!data || data.length === 0) {
    return res.status(200).json({ duplicado: true });
  }
  res.status(201).json({ duplicado: false });
});

app.use((req, res) => {
  res.status(404).json({ erro: "rota_inexistente" });
});

app.use((err, req, res, next) => {
  if (err.type === "entity.parse.failed") {
    return res.status(400).json({ erro: "json_invalido" });
  }
  console.error(err);
  res.status(500).json({ erro: "erro_interno" });
});

app.listen(PORTA, () => {
  console.log(`${SERVICO} rodando na porta ${PORTA}`);
});
