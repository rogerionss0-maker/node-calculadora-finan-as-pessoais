# API financas-claudia — especificação (v1.0.0)

Serviço Express que grava os lançamentos no Supabase. Todas as respostas são JSON.

## Configuração
| Variável | Obrigatória | Uso |
|---|---|---|
| `SUPABASE_URL` | sim | endereço do projeto Supabase |
| `SUPABASE_KEY` | sim | chave de acesso; nunca fica no código |
| `PORT` | não | porta do servidor (reserva: 3000) |

Lidas do arquivo `.env` (modelo em `.env.example`). Sem as duas obrigatórias, o servidor não sobe.

## GET /health
- **200** `{ "servico": "financas-claudia", "versao": "1.0.0" }`

## GET /status
Para saber se o serviço está no ar. Não consulta o Supabase: um 200 aqui não garante que o banco responde.
- **200** `{ "servico": "financas-claudia", "versao": "1.0.0", "hora": "2026-11-26T22:10:00.000Z" }`
  - `hora`: hora atual do servidor, ISO 8601 em UTC.

## POST /lancamentos
Insere uma linha na tabela `lancamentos`.

### Entrada (corpo JSON)
Todos os campos são obrigatórios.

| Campo | Tipo | Regra |
|---|---|---|
| `usuario_id` | texto (uuid) | uuid do usuário no Supabase; é gravado na coluna `user_id`. A API só verifica se veio preenchido |
| `conta_id` | número | inteiro maior que zero; a conta precisa ser desse usuário |
| `categoria_id` | número | inteiro maior que zero; a categoria precisa ser desse usuário |
| `tipo` | texto | `entrada` ou `saida` |
| `valor` | número ou texto numérico | maior que zero |
| `data_lancamento` | texto `YYYY-MM-DD` | data real (`2026-02-31` é recusada) |
| `descricao` | texto | não pode ser vazio nem só espaços |

Exemplo:
```json
{ "usuario_id": "00000000-0000-0000-0000-000000000000", "conta_id": 2, "categoria_id": 4,
  "tipo": "saida", "valor": "325.00", "data_lancamento": "2026-11-10",
  "descricao": "Churrascaria Rodízio" }
```

Outros campos enviados são ignorados. O `lancamento_id` é gerado pelo banco.

### Saída
- **201** `{ "criado": true, "lancamento_id": 1101 }`

### Regras dos 400
Nenhum 400 chega a chamar o Supabase. Avaliadas nesta ordem; a primeira que falhar responde.

1. **`valor` ausente, não numérico ou ≤ 0** (também vale para JSON malformado):
   `{ "erro": "valor_invalido" }`
2. **Outros campos ausentes ou inválidos:**
   `{ "erro": "campos_invalidos", "campos": ["descricao"] }`
   - `campos` lista só os campos errados, na ordem: `usuario_id`, `conta_id`, `categoria_id`, `tipo`, `data_lancamento`, `descricao`.

### Erro ao gravar
- **500** `{ "erro": "erro_ao_gravar" }` quando o Supabase devolve erro ou não responde.
  O detalhe aparece apenas no log do servidor, na linha `Erro do Supabase:`.
  - `23503` (chave estrangeira): por exemplo, a conta ou a categoria não existe ou não é do usuário.
  - Um `usuario_id` preenchido que não seja um uuid válido também deve cair aqui, não em um 400.

## Mudanças de contrato
- `data` passou a se chamar `data_lancamento`.
- `usuario_id`, `conta_id`, `categoria_id` e `tipo` passaram a ser obrigatórios.
- `usuario_id` passou de número para o uuid do usuário.
- O 201 devolve `criado` e `lancamento_id`; não devolve mais `valor`, `descricao` e `data`.

## Pendências (resolver antes de usar no banco real)
- **Autenticação:** a API não identifica quem chama e aceita o `usuario_id` enviado no corpo.
- **Permissão (RLS):** a chave *secret* (`service_role`) ignora a RLS. Quem acessar a API e souber um uuid pode gravar em nome dessa pessoa. Usar só em teste local; não publicar sem autenticação.
- **Validação:** o formato do uuid em `usuario_id` não é verificado.
