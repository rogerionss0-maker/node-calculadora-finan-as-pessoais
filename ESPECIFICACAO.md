# API financas-claudia — especificação (v1.0.0)

Serviço Express que lê e grava os lançamentos no Supabase. Todas as respostas são JSON.

## Configuração
| Variável | Obrigatória | Uso |
|---|---|---|
| `SUPABASE_URL` | sim | endereço do projeto Supabase |
| `SUPABASE_KEY` | sim | chave de acesso ao banco; nunca fica no código |
| `API_TOKEN` | sim | senha da API, mínimo 16 caracteres |
| `PORT` | não | porta do servidor (reserva: 3000); no Railway é informada por ele |

Lidas do arquivo `.env` (modelo em `.env.example`) ou, no Railway, de *Variables*. Sem as obrigatórias, o servidor não sobe. Mudanças no `.env` só valem depois de reiniciar. Requer Node 20 ou mais novo.

## Autenticação
`GET /transacoes` e `POST /lancamentos` exigem o cabeçalho `Authorization: Bearer <API_TOKEN>`.
- Sem o cabeçalho, ou com token errado: **401** `{ "erro": "nao_autorizado" }`. A checagem vem antes de qualquer validação.
- `GET /health` e `GET /status` são abertos.

## GET /health
- **200** `{ "servico": "financas-claudia", "versao": "1.0.0" }`

## GET /status
Para saber se o serviço está no ar. Não consulta o Supabase: um 200 aqui não garante que o banco responde.
- **200** `{ "servico": "financas-claudia", "versao": "1.0.0", "hora": "2026-11-26T22:10:00.000Z" }`
  - `hora`: hora atual do servidor, ISO 8601 em UTC.

## GET /transacoes?mes=AAAA-MM
Lançamentos do **usuário 1** (a Cláudia) no mês, com os totais por tipo. Exige token.

### Entrada
| Parâmetro | Regra |
|---|---|
| `mes` | obrigatório, formato `AAAA-MM`, ano de 1900 a 2999, mês de `01` a `12` (ex.: `2025-05`) |

### Saída
- **200**
  ```json
  {
    "mes": "2026-11",
    "usuario_id": 1,
    "totais": { "entrada": 0, "saida": 995, "saldo": -995 },
    "quantidade": 3,
    "lancamentos": [
      { "lancamento_id": 3, "conta_id": 1, "categoria_id": 1, "tipo": "saida",
        "valor": 345, "data_lancamento": "2026-11-10", "descricao": "Churrascaria Rodízio" }
    ]
  }
  ```
  - O período vai do dia 1 do mês até o dia 1 do mês seguinte (exclusive), sem depender de fuso horário.
  - Ordem: `data_lancamento` mais recente primeiro; empate por `lancamento_id` maior primeiro.
  - `totais`: somados em centavos (sem erro de arredondamento). `saldo = entrada − saida`. Mês sem lançamentos: lista vazia e totais `0`.
  - Não há filtro por `situacao` (previsto/realizado): a coluna não existe no banco hoje.
  - Mais de 1000 lançamentos no mês são lidos em várias páginas, sem corte.
  - Resposta com `Cache-Control: no-store`.

### Erros
- **400** `{ "erro": "mes_invalido" }`: `mes` ausente, vazio, repetido (`?mes=a&mes=b`), com espaço ou fora do formato (`2025-13`, `2025-5`, `2025-05-01`).
- **500** `{ "erro": "erro_ao_consultar" }`: o Supabase devolveu erro ou não respondeu. O detalhe aparece só no log do servidor.

## POST /lancamentos
Insere uma linha na tabela `lancamentos`. Exige token.

### Entrada (corpo JSON)
Todos os campos são obrigatórios.

| Campo | Tipo | Regra |
|---|---|---|
| `usuario_id` | número | inteiro maior que zero (texto, inclusive uuid, é recusado) |
| `conta_id` | número | inteiro maior que zero; a conta precisa ser desse usuário |
| `categoria_id` | número | inteiro maior que zero; a categoria precisa ser desse usuário |
| `tipo` | texto | `entrada` ou `saida` |
| `valor` | número ou texto numérico | maior que zero |
| `data_lancamento` | texto `YYYY-MM-DD` | data real (`2026-02-31` é recusada) |
| `descricao` | texto | não pode ser vazio nem só espaços |

Exemplo:
```json
{ "usuario_id": 1, "conta_id": 1, "categoria_id": 5, "tipo": "saida",
  "valor": "325.00", "data_lancamento": "2026-11-10", "descricao": "Churrascaria Rodízio" }
```

Outros campos enviados são ignorados. O `lancamento_id` é gerado pelo banco.

### Saída
- **201** `{ "criado": true, "lancamento_id": 1101 }`

### Erros
Nenhum 400 chega a chamar o Supabase. Avaliadas nesta ordem; a primeira que falhar responde.

1. **401** `{ "erro": "nao_autorizado" }`
2. **400** `{ "erro": "valor_invalido" }`: `valor` ausente, não numérico ou ≤ 0.
3. **400** `{ "erro": "campos_invalidos", "campos": ["descricao"] }`: lista só os campos errados, na ordem `usuario_id`, `conta_id`, `categoria_id`, `tipo`, `data_lancamento`, `descricao`.
4. **400** `{ "erro": "json_invalido" }`: corpo que não é um JSON válido.
5. **500** `{ "erro": "erro_ao_gravar" }`: o Supabase devolveu erro ou não respondeu. O detalhe aparece só no log (`Erro do Supabase:`). `23503` (chave estrangeira) costuma indicar conta ou categoria que não existe ou não é do usuário.

## Outras respostas
- Rota inexistente: **404** `{ "erro": "rota_inexistente" }`.
- Erro inesperado: **500** `{ "erro": "erro_interno" }`.

## Mudanças de contrato
- `data` passou a se chamar `data_lancamento`.
- `usuario_id`, `conta_id`, `categoria_id` e `tipo` passaram a ser obrigatórios no POST.
- O 201 devolve `criado` e `lancamento_id`.
- O `POST /lancamentos` passou a exigir token.
- JSON malformado passou de `valor_invalido` para `json_invalido`.

## Pendências
- **Publicação:** o token é uma senha única para todos os chamadores. Se vazar, troque `API_TOKEN` (no `.env` e no Railway).
- **Chave do banco:** a chave *secret* ignora a RLS; a proteção da API depende só do token. Não compartilhe a URL junto com o token.
- **Usuário fixo:** `GET /transacoes` só devolve o usuário 1.
- **Previstos:** sem a coluna `situacao`, os totais somam todos os lançamentos do mês.
