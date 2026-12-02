# QAR · Qualidade do Ar MT

Portal de qualidade do ar de Mato Grosso (Sema-MT e UFMT/PPGFA): junta os sensores
PurpleAir do estado com as estações Thermo Grid 5000 e AQMS06, calcula o IQAr
(Resolução Conama nº 506/2024) e mostra tudo em <https://qualidadedoar-mt.github.io>.

Em desenvolvimento, o acesso é só para contas criadas pelo administrador.

## Estrutura

| Caminho | O que é |
|---|---|
| `index.html` | Arquivo **gerado** por `codigo-fonte/build.py`. Não editar à mão |
| `codigo-fonte/app/` | Portal: `app.js` (login, acesso e camada de dados do Firestore), `portal.js` (telas, mapa), `comum.js` (IQAr e cálculo do boletim), `historico.js` (Medições e Boletins), `conversa.js` (Comunidade e Pergunte à Sema), `demo.js` (modo demonstração), `firebase.js`, `geo.js` |
| `codigo-fonte/estilo.css`, `codigo-fonte/index.html` | Estilo e molde da página |
| `codigo-fonte/coletor/` | `coletar.py` (PurpleAir, canais A/B, correção EPA, IQAr, publicação) e `boletim.py` (boletim diário) |
| `codigo-fonte/agente_local/` | Envia ao Firestore os dados das estações Thermo Grid 5000 e AQMS06 |
| `firestore.rules` | Regras de acesso (publicadas pelo console do Firebase) |
| `.github/workflows/` | `dados.yml` (coleta a cada 10 min; cada rodada dura ~1 h e dispara a seguinte), `boletim.yml` (boletim diário, 00h17) e `testes.yml` |

## Gerar o index.html

```
cd codigo-fonte
npm install        (só na primeira vez)
python build.py    -> gera ../index.html
```

Aberto direto do disco (`file://`), o portal entra em modo demonstração, sem login.

## Firebase (projeto `qualidadedoar-mt`, plano Spark)

- Authentication por e-mail/senha, **sem autocadastro**: as contas são criadas em
  Authentication › Usuários.
- Na primeira entrada a pessoa cria o próprio perfil `users/{uid}` como `pending`. O admin
  libera na página **Equipe** do portal. O primeiro admin é definido no console do Firestore:
  `users/{uid}` com `role = "admin"` e `status = "active"`.
- Papéis em `users/{uid}.role`: `leitor`, `sema` (equipe técnica: responde perguntas, revisa
  boletins, modera comentários) e `admin` (também gerencia contas).
- Coleções:
  - `portal/estado`: resumo em tempo real publicado pelo coletor;
  - `medicoes/AAAA-MM-DD`: leituras de 10 min de cada estação e poluente
    (`{estação: {pm25|pm10|o3|no2|so2|co: {HHMM: valor}}}`);
  - `historico/AAAA-MM-DD`: formato antigo, só MP2,5 (até 30/11/2026; o boletim ainda lê);
  - `boletins/AAAA-MM-DD`: boletim do dia (por estação e município) e `boletins_mes/AAAA-MM`
    (resumo de cada dia, usado no calendário e na contagem de dias inadequados);
  - `comentarios/{id}`: "Como está o ar na sua região";
  - `perguntas/{id}` e `perguntas/{id}/mensagens/{id}`: Pergunte à Sema;
  - `entrada/{estação}` (agente local) e `users/{uid}`.

## Segredos do repositório (Settings › Secrets and variables › Actions)

- `FIREBASE_SERVICE_ACCOUNT`: JSON da conta de serviço (Firebase › Contas de serviço).
- `PURPLEAIR_API_KEY`: chave de leitura da API PurpleAir. Sem ela, a coleta usa só as
  estações locais; sem nenhuma fonte, não publica nada e o portal mostra demonstração.

## Estações locais (Thermo GM-5000 e AQMS06)

- Cadastro em `codigo-fonte/coletor/estacoes.json` › `estacoes_locais` (nome, município, posição).
  `"validacao": true` = aparece no mapa e em Medições, mas fica fora do IQAr, dos boletins e da
  contagem de dias inadequados. Para liberar, mude para `false`.
- **Thermo GM-5000** (`codigo-fonte/agente_local/thermo/`): `enviar_qar.py` roda na BeagleBone
  (Python 3.5) a cada 10 min pelo `qar-thermo.timer`. Lê o `panna.db` só para leitura, faz médias
  de 10 min, converte O3/NO2/SO2 de ppb para µg/m³ (temperatura e pressão medidas) e grava
  `medicoes/{dia}` (campo da estação) e `entrada/{estação}`. Entra com login anônimo; na primeira
  vez cria o pedido e o admin clica **Liberar estação** na página Equipe. Instalação como root:
  `bash instalar.sh thermo-ufmt`. Histórico: `enviar_qar.py --desde AAAA-MM-DD` (refaz os dias e
  apaga os dias da faixa sem dados). O `timeRec` do `panna.db` é UTC; as médias são gravadas em
  hora de Cuiabá (UTC−4). Para uma estação nova criar o login anônimo, ligue por alguns minutos
  *Authentication › Configurações › Ações do usuário › Ativar criação* e desligue em seguida.
  `bash estabilizar.sh` evita que a aquisição pare: a limpeza do banco (`GridDBPurge`) passa a
  ser diária, o `vigia-panna.timer` reinicia o `panna` se ele ficar 15 min sem gravar (máx. 1×/h)
  e a exportação CSV do MCLIMA passa a rodar a cada 10 min.
- `agente_local/enviar_estacao.py`: alternativa genérica a partir de CSV do datalogger.

## Método

- **PurpleAir**: média dos canais A e B (descartada se diferem mais de 5 µg/m³ e 70 %), correção
  nacional da US EPA (Barkjohn et al., 2021, com extensão para fumaça) e ajuste linear local
  definido em `coletor/estacoes.json` (colocalização com a Thermo Grid 5000).
- **IQAr**: faixas da Resolução Conama nº 506/2024 (orientação técnica do MMA, jan/2025).
  MP2,5, MP10 e SO2 em média de 24 h; O3 e CO em média móvel de 8 h; NO2 em média de 1 h.
  Média de 24 h marcada como não representativa com menos de 75 % dos dados.
- **Boletim diário** (`coletor/boletim.py`, mesmo cálculo em `app/comum.js` para o dia em
  andamento): médias horárias; média de 24 h do dia (MP2,5, MP10, SO2), maior média móvel de 8 h
  (O3, CO) e maior média horária (NO2); médias móveis hora a hora. Índice do dia com pelo menos
  12 horas de dado (representativo com 18). O município recebe o índice do equipamento com o
  maior valor. Dia **inadequado**: faixas Ruim, Muito ruim ou Péssima (IQAr acima de 80).

## Testes

`python -m pytest -q codigo-fonte/coletor/tests`

Recalcular um boletim: Actions › Boletim diário › Run workflow, com o dia no campo.
