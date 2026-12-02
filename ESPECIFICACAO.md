# API financas-claudia — especificação (v1.0.0)

Serviço Express que lê e grava os lançamentos no Supabase. Todas as respostas são JSON.

## Configuração
| Variável | Obrigatória | Uso |
|---|---|---|
| `SUPABASE_URL` | sim | endereço do projeto Supabase |
| `SUPABASE_KEY` | sim | chave de acesso ao banco; nunca fica no código |
| `PORT` | não | porta do servidor (reserva: 3000); no Railway é informada por ele |
| `TALLY_CONTA_ID` | não | conta dos lançamentos vindos do Tally (padrão 1) |
| `TALLY_CATEGORIA_ID` | não | categoria das saídas vindas do Tally (padrão 1) |
| `TALLY_CATEGORIA_ENTRADA_ID` | não | categoria das entradas vindas do Tally (padrão 13) |

Lidas do arquivo `.env` (modelo em `.env.example`) ou, no Railway, de *Variables*. Sem as obrigatórias, o servidor não sobe. Mudanças no `.env` só valem depois de reiniciar. Requer Node 20 ou mais novo.

## Autenticação
**Nenhuma.** Todas as rotas são abertas: quem tiver a URL lê os lançamentos e grava novos.

## GET /health
- **200** `{ "servico": "financas-claudia", "versao": "1.0.0" }`

## GET /status
Para saber se o serviço está no ar. Não consulta o Supabase: um 200 aqui não garante que o banco responde.
- **200** `{ "servico": "financas-claudia", "versao": "1.0.0", "hora": "2026-11-26T22:10:00.000Z" }`
  - `hora`: hora atual do servidor, ISO 8601 em UTC.

## GET /transacoes?mes=AAAA-MM
Lançamentos do **usuário 1** (a Cláudia) no mês, com os totais por tipo.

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
Insere uma linha na tabela `lancamentos`.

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

1. **400** `{ "erro": "valor_invalido" }`: `valor` ausente, não numérico ou ≤ 0.
2. **400** `{ "erro": "campos_invalidos", "campos": ["descricao"] }`: lista só os campos errados, na ordem `usuario_id`, `conta_id`, `categoria_id`, `tipo`, `data_lancamento`, `descricao`.
3. **400** `{ "erro": "json_invalido" }`: corpo que não é um JSON válido.
4. **500** `{ "erro": "erro_ao_gravar" }`: o Supabase devolveu erro ou não respondeu. O detalhe aparece só no log (`Erro do Supabase:`). `23503` (chave estrangeira) costuma indicar conta ou categoria que não existe ou não é do usuário.

## POST /webhooks/tally
Recebe as respostas do formulário do Tally e grava cada uma como um lançamento. Um mesmo `submissionId` nunca vira dois lançamentos.

**Todo lançamento é gravado para a Cláudia (`usuario_id` 1).** O e-mail do formulário não é usado: qualquer e-mail, vazio ou até a ausência do campo, grava na conta dela.

### Requisito no banco
A tabela `lancamentos` precisa da coluna `submissao_tally` com índice **único e sem cláusula `where`** (o `onConflict` não funciona com índice parcial):
```sql
alter table lancamentos add column submissao_tally text;
create unique index lancamentos_submissao_tally_key on lancamentos (submissao_tally);
```
Sem isso, todo envio válido responde 500 `erro_ao_gravar`.

### Entrada (corpo JSON do Tally)
```json
{
  "createdAt": "2026-12-02T00:46:22.714Z",
  "data": {
    "submissionId": "lap8AGk",
    "createdAt": "2026-12-02T00:46:22.000Z",
    "fields": [
      { "key": "question_Rv8Xzp", "label": "E-mail", "type": "INPUT_EMAIL", "value": "claudia@exemplo.com.br" },
      { "key": "question_4APgld", "label": "Tipo de Lançamento", "type": "DROPDOWN",
        "value": ["7b7afbcf-f91c-4010-805c-1d13adde65c6"],
        "options": [{ "id": "7b7afbcf-f91c-4010-805c-1d13adde65c6", "text": "Entrada" },
                    { "id": "ae662b55-56cd-4b94-b18c-7aca9257be49", "text": "Saída" }] },
      { "key": "question_j5GO8Y", "label": "Valor", "type": "INPUT_NUMBER", "value": 1000 },
      { "key": "question_21OM9g", "label": null, "type": "INPUT_TEXT", "value": "Salário" }
    ]
  }
}
```
Os demais campos do Tally (`eventId`, `formId`, links etc.) são ignorados. `fields` também pode ser um objeto simples `{ "email", "valor", "data", "descricao" }`.

### Como cada campo é lido
Cada campo é reconhecido pelo rótulo (sem acento e sem diferenciar maiúsculas) e, se o rótulo não bater ou vier `null`, pelo tipo do campo.

| Dado | Rótulos aceitos | Tipo do campo no Tally | Regra |
|---|---|---|---|
| `submissionId` | (em `data.submissionId`) | | texto não vazio; vai para `submissao_tally` |
| e-mail | `E-mail`, `Email` | `INPUT_EMAIL` | **ignorado**: não identifica ninguém e não é validado |
| tipo | `Tipo`, `Tipo de Lançamento` | `DROPDOWN`, `MULTIPLE_CHOICE` | texto da opção marcada: `Entrada` ou `Saída`. Sem campo de tipo no formulário, vale `saida` |
| valor | `Valor` | `INPUT_NUMBER` | número ou texto no formato brasileiro: `1000`, `"1.250,80"`, `"R$ 1.250,80"`; maior que zero, até 2 casas |
| data | `Data` | `INPUT_DATE` | `AAAA-MM-DD` ou `DD/MM/AAAA`, data real. **Sem campo de data**, vale o dia do envio (`data.createdAt`, ou `createdAt` do topo) no **horário de São Paulo** |
| descrição | `Descrição` | `INPUT_TEXT`, `TEXTAREA` | texto não vazio |

- A data do envio usa o fuso de São Paulo: `2026-12-02T00:46Z` vira `2026-12-01`.
- Conta e categoria não vêm do formulário. A conta é `TALLY_CONTA_ID`; a categoria é `TALLY_CATEGORIA_ID` para saída e `TALLY_CATEGORIA_ENTRADA_ID` para entrada.

### Saída
- **201** `{ "duplicado": false }`: lançamento criado.
- **200** `{ "duplicado": true }`: o `submissionId` já existia (reenvio do Tally); nada foi criado nem alterado, mesmo que o reenvio traga valores diferentes.

A deduplicação é feita pelo banco, de forma atômica (`upsert` com `onConflict: submissao_tally` e `ignoreDuplicates`), sem consultar `lancamentos` antes de gravar. Envios simultâneos do mesmo `submissionId` geram um único lançamento.

### Erros
Nenhum 400 grava no banco. O Tally tenta de novo qualquer resposta que não seja 2xx.

1. **400** `{ "erro": "campos_invalidos", "campos": ["valor"] }`: lista só os campos errados, na ordem `submissionId`, `tipo`, `valor`, `data`, `descricao`. Opção de tipo desconhecida (ou lista sem `options`) cai em `tipo`.
2. **400** `{ "erro": "json_invalido" }`: corpo que não é um JSON válido.
3. **500** `{ "erro": "erro_ao_gravar" }`: o Supabase devolveu erro ou não respondeu. O detalhe aparece só no log. `23503` (chave estrangeira) costuma indicar que a conta ou a categoria padrão não existe ou não é da Cláudia.

## Outras respostas
- Rota inexistente: **404** `{ "erro": "rota_inexistente" }`.
- Erro inesperado: **500** `{ "erro": "erro_interno" }`.

## Mudanças de contrato
- `data` passou a se chamar `data_lancamento`.
- `usuario_id`, `conta_id`, `categoria_id` e `tipo` passaram a ser obrigatórios no POST.
- O 201 devolve `criado` e `lancamento_id`.
- JSON malformado passou de `valor_invalido` para `json_invalido`.
- Nova rota `POST /webhooks/tally`.

## Pendências
- **Sem autenticação:** com a chave *secret* (que ignora a RLS), qualquer pessoa com a URL pública lê os dados da Cláudia e grava lançamentos no banco. Use só em teste local ou com a URL mantida em segredo.
- **Webhook sem assinatura:** `POST /webhooks/tally` não verifica a assinatura do Tally e não confere o e-mail. Quem souber a URL cria lançamentos na conta da Cláudia.
- **Usuário fixo no Tally:** o webhook só grava para o usuário 1. Para outras pessoas, será preciso voltar a identificar por e-mail e ter conta e categoria próprias.
- **Banco:** a coluna `submissao_tally` e o índice único precisam existir (ver o SQL na seção do webhook).
- **Usuário fixo:** `GET /transacoes` só devolve o usuário 1.
- **Previstos:** sem a coluna `situacao`, os totais somam todos os lançamentos do mês.
