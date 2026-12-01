require("dotenv").config({ quiet: true });

const crypto = require("crypto");
const express = require("express");
const { createClient } = require("@supabase/supabase-js");

const { SUPABASE_URL, SUPABASE_KEY, API_TOKEN } = process.env;

if (!SUPABASE_URL || !SUPABASE_KEY) {
  console.error("Defina SUPABASE_URL e SUPABASE_KEY no arquivo .env (veja .env.example).");
  process.exit(1);
}

if (!API_TOKEN || API_TOKEN.length < 16) {
  console.error("Defina API_TOKEN (mínimo 16 caracteres) no arquivo .env (veja .env.example).");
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
// O Supabase devolve no máximo 1000 linhas por consulta; lemos o mês em páginas.
const TAMANHO_PAGINA = 1000;
// Formato estrito AAAA-MM, de 1900 a 2999 (mês 01 a 12).
const MES_VALIDO = /^(19|2\d)\d{2}-(0[1-9]|1[0-2])$/;

app.use(express.json());

// Exige "Authorization: Bearer <API_TOKEN>". Compara por hash, em tempo constante.
const hash = (texto) => crypto.createHash("sha256").update(texto).digest();
function exigirToken(req, res, next) {
  const [esquema, token] = (req.get("authorization") || "").split(" ");
  const ok = esquema === "Bearer" && token && crypto.timingSafeEqual(hash(token), hash(API_TOKEN));
  if (!ok) {
    res.set("WWW-Authenticate", "Bearer");
    return res.status(401).json({ erro: "nao_autorizado" });
  }
  next();
}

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

app.get("/transacoes", exigirToken, async (req, res) => {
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

app.post("/lancamentos", exigirToken, async (req, res) => {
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
