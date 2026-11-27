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

app.post("/lancamentos", async (req, res) => {
  const { usuario_id, conta_id, categoria_id, tipo, valor, data_lancamento, descricao } = req.body || {};

  // Aceita apenas número ou texto numérico (ex.: "89.05"); rejeita true, null, [], {} etc.
  const valido = typeof valor === "number" || (typeof valor === "string" && valor.trim() !== "");
  const numero = valido ? Number(valor) : NaN;

  if (!Number.isFinite(numero) || numero <= 0) {
    return res.status(400).json({ erro: "valor_invalido" });
  }

  const campos = [];
  if (!usuario_id) campos.push("usuario_id");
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

// JSON malformado no corpo também cai na regra de valor inválido.
app.use((err, req, res, next) => {
  if (err.type === "entity.parse.failed") {
    return res.status(400).json({ erro: "valor_invalido" });
  }
  console.error(err);
  res.status(500).json({ erro: "erro_interno" });
});

app.listen(PORTA, () => {
  console.log(`${SERVICO} rodando na porta ${PORTA}`);
});
