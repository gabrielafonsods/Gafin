# Gafin

Controle financeiro pessoal, feito como **PWA** para o iPhone. Os dados ficam **somente no aparelho** (IndexedDB) e o app se atualiza sozinho quando você dá `git push`.

## Como publicar (uma vez só)

1. Crie o repositório no GitHub e envie este projeto (branch `main`).
2. No GitHub: **Settings → Pages → Build and deployment → Source: GitHub Actions**.
3. Pronto. A cada `git push` na `main`, o workflow `.github/workflows/deploy.yml` roda `node scripts/build.mjs` e publica a pasta `dist/`.
4. No iPhone: abra `https://SEU-USUARIO.github.io/NOME-DO-REPO/` no **Safari** → Compartilhar → **Adicionar à Tela de Início**.

## Dia a dia

```
# edite os arquivos em src/
git add .
git commit -m "o que mudou"
git push
```

Em ~1 minuto o GitHub publica. No iPhone, ao abrir o app (ou voltar a ele), aparece **"Nova versão disponível. Atualizar agora?"**. Ao tocar em **Atualizar**, o app recarrega já na versão nova. Nada é reinstalado e nenhum dado é apagado.

Testar no PC: `npm run dev` → http://localhost:8080 (refaz o build ao salvar arquivos em `src/`).

## Como a atualização funciona

| Peça | O que faz |
|---|---|
| `scripts/build.mjs` | Copia `src/` para `dist/`, calcula o SHA-256 de cada arquivo e grava essa lista + um `BUILD_ID` dentro do `sw.js`. O `BUILD_ID` vem do conteúdo: se nada mudou, o `sw.js` fica idêntico e ninguém recebe aviso. |
| `src/sw.js` | Guarda os arquivos do app em um cache **por versão** (`gafin-app-<BUILD_ID>`). Baixa ignorando o cache HTTP do GitHub Pages (que segura arquivos por 10 min), com **tempo-limite de 25 s por arquivo, até 3 tentativas e no máximo 6 downloads ao mesmo tempo**, e confere o hash. Se um arquivo do **código** (html/js/css) não baixar, a instalação falha e a versão antiga segue funcionando; arquivos **opcionais** (imagens, fontes) que falharem só viram aviso e são buscados quando usados. Grava um relatório do que deu errado (`gafin-diag`). **Não ativa sozinho**: espera o usuário aceitar. |
| `src/js/pwa/update-manager.js` | Registra o SW com `updateViaCache: 'none'` e procura versão nova ao abrir, ao voltar ao primeiro plano (o iOS quase nunca "reabre" o app, só retoma), ao voltar a internet e a cada 30 min. Acompanha a instalação até o fim (pronta, falhou ou demorou demais), inclusive uma que começou antes da página abrir. |
| `src/js/pwa/boot.js` + `update-ui.js` | Mostram o aviso. Ficam **fora** do `main.js` de propósito: se uma versão com bug quebrar o app, o aviso ainda aparece e entrega a correção. |
| Perfil → Aplicativo e Backup | Mostra a versão instalada, o botão "Verificar atualizações" (com o motivo se a atualização falhar) e o botão **"Reparar aplicativo"**. |

## Se a atualização travar no iPhone

1. Deixe o app aberto, com a tela ligada, boa conexão e **sem Modo de Baixa Energia**, e toque em Perfil → Verificar atualizações.
2. Se aparecer uma falha, ela diz o arquivo e o motivo (anote e me mande).
3. Toque em **Reparar aplicativo**: descarta a instalação travada e instala a versão mais recente agora. Não apaga dados.
4. Último recurso (apaga os dados locais do app, **faça backup antes**): Perfil → Exportar backup, remover o ícone da Tela de Início, adicionar de novo pelo Safari e Perfil → Restaurar backup.

## Valores e saldos

- **Campos de valor** usam máscara de app de banco: digitar `5` mostra `R$ 0,05`, `500` mostra `R$ 5,00` (os dígitos entram pela direita). Só números; colar `1.234,56` ou `1234.5` entende o decimal. Saldo inicial aceita negativo pelo botão **±** (o teclado do iPhone não tem "−"). A moeda (BRL/USD/EUR) segue a escolhida no Perfil. Regras em `src/js/money.js` e `src/js/money-input.js`.
- **Contas em centavos:** somas e saldos são feitos em números inteiros de centavos (`R$ 0,10 + R$ 0,20 = R$ 0,30` exato) e os valores são gravados com 2 casas.
- **Transferência** é um lançamento só, com conta de **origem** e de **destino**: tira da origem e põe no destino (o total não muda) e **não conta** como receita nem despesa. Ao excluir uma das contas, a transferência vira entrada/saída na outra conta (marcada `fromTransfer`) para o saldo dela não mudar, também fora das receitas/despesas do mês.
- **Conta pendente** (a pagar/receber) só mexe no saldo quando é paga; faturas de cartão e aportes em objetivos também saem do saldo da conta de origem.
- **Projeção de caixa** (Relatórios) usa as mesmas pendências: contas vencidas entram no 1º dia, faturas do cartão entram no vencimento.

## iPhone e telas pequenas

- `src/css/mobile.css` (carregado por último) concentra os ajustes de celular: cabeçalho fixo no topo com ☰ + título + sino, dashboard em grade compacta, **lançamentos em formato de cartão** (valor sempre visível), alvos de toque de 40 a 44 px, folhas de formulário com margem para a barra do iPhone e espaço no fim da página para o botão **+** não cobrir o último item.
- Botões, campos e gráficos usam a mesma fonte do app (Poppins); o Chart.js carrega com `defer` e as fontes principais são pré-carregadas.
- Lista de transações desenha **50 por vez** ("Mostrar mais"), e as linhas fora da tela não são pintadas (`content-visibility`), o que mantém a tela leve com milhares de lançamentos.
- **Exportar CSV** (Transações): padrão brasileiro (`;`, vírgula decimal, UTF-8 com BOM), despesa negativa, proteção contra fórmula em texto; no iPhone abre a folha de compartilhamento.
- Para auditar: abra o app com largura de 390 px e confira rolagem lateral, textos < 12 px e botões < 40 px.

## Garantias para os dados

- O banco se chama `gafin` e esse nome nunca muda.
- O `sw.js` **nunca** toca em IndexedDB; só apaga caches `gafin-app-*` de versões antigas.
- Único código que apaga dados: "Apagar todos os meus dados" (Perfil), com confirmação digitando `APAGAR`.
- Mudou a estrutura do banco? **Não apague nada**: adicione uma migration no final de `src/js/db/migrations.js` (há um exemplo comentado). Cada migration roda numa transação única: se der erro, o navegador desfaz tudo e o banco continua como estava.
- O app pede `navigator.storage.persist()`. Mesmo assim, o iOS pode despejar dados de sites em casos extremos (pouco espaço). Por isso existe **Exportar/Restaurar backup** no Perfil. Exporte de vez em quando.

## Cartões de crédito

- Cadastre o cartão em **Cartões → Novo Cartão** (apelido, limite, dia que a fatura fecha e dia de vencimento).
- Lance compras no cartão (à vista ou parceladas) pela tela do cartão ou pelo botão **+** (escolha o cartão como conta).
- **Fechamento é inclusivo:** com fechamento no dia 10, compras até o dia 10 entram na fatura que fecha nele; a partir do dia 11, na seguinte.
- Compra parcelada consome o limite pelo valor **total**; o limite volta conforme as faturas são pagas.
- Pagamentos de fatura podem ser parciais e ficam registrados em `cardPayments` (não contam como despesa nos relatórios; só reduzem o saldo da conta de origem).
- Regras de fatura: `src/js/cards-logic.js` (funções puras). Tela: `src/js/cards.js`.

## Objetivos

- Cada objetivo tem nome, valor alvo, prazo opcional, prioridade, ícone e cor. Dá para editar, arquivar e excluir.
- **Guardar dinheiro / Retirar:** cada aporte entra no histórico; opcionalmente sai do saldo de uma conta (e a retirada devolve). Excluir o objetivo devolve às contas o que saiu delas.
- **Objetivo vinculado a uma conta** (poupança/investimento) acompanha o saldo da conta; nesse caso não há aportes manuais.
- **Prazo:** o app calcula quanto guardar por mês e se você está no ritmo (conta a partir do dia em que o prazo foi definido) e estima a data de conclusão pelo seu ritmo real.
- Regras: `src/js/goals-logic.js` (funções puras). Tela: `src/js/goals.js`.

## Contas a Pagar/Receber

- Uma conta a pagar/receber é uma transação com `isPaid: false` (vencimento = data da transação). Cadastre em **Contas a Pagar → Nova conta**, com repetição mensal opcional (2 a 60 vezes).
- A tela mostra vencidas, hoje, 7 dias, 30 dias, depois e pagas, mais um resumo no topo e um selo no menu com o que está vencido ou vence hoje.
- **Faturas de cartão entram na lista** pelo valor que falta pagar; "Pagar fatura" abre o mesmo pagamento da tela Cartões.
- Conta pendente **não mexe no saldo**: o saldo só muda quando a conta é paga/recebida (e volta se o pagamento for desfeito).
- Regras: `src/js/payables-logic.js` (funções puras). Tela: `src/js/payables.js`.

## Categorias

- Cadastro em **Categorias** (nome, tipo despesa/receita/ambas, ícone e cor). Nos formulários (lançamento, conta a pagar, compra no cartão, orçamento) a categoria é uma **lista**, com a opção "＋ Nova categoria…" e atalhos para as mais usadas.
- Lançamentos e orçamentos guardam o **nome** da categoria. Renomear atualiza todos; excluir uma categoria em uso move os lançamentos para a categoria escolhida.
- A migration v4 cria a lista a partir das categorias padrão **mais as que você já tinha digitado**, então nada some. Backups antigos e "Apagar tudo" também recriam a lista.
- Regras: `src/js/categories-logic.js` (puras) e `src/js/db/category-seed.js`. Tela: `src/js/categories.js`.

## Estrutura

```
.github/workflows/deploy.yml   deploy automático no GitHub Pages
scripts/build.mjs              build + carimbo do Service Worker
scripts/dev-server.mjs         servidor local (npm run dev)
src/index.html
src/manifest.webmanifest
src/sw.js                      modelo do Service Worker (carimbado no build)
src/js/db/                     IndexedDB: migrations (v1 inicial, v2 cartões, v3 objetivos, v4 categorias), abertura, repositório
src/js/cards-logic.js          regras de fatura/parcelas/limite (puras)
src/js/cards.js                tela de cartões
src/js/goals-logic.js          regras de objetivos (puras)
src/js/goals.js                tela de objetivos
src/js/payables-logic.js       regras de contas a pagar/receber (puras)
src/js/payables.js             tela de contas a pagar/receber
src/js/categories-logic.js     regras de categorias (puras)
src/js/categories.js           tela de categorias + campos de categoria dos formulários
src/js/money.js                dinheiro em centavos, formatação e leitura de texto (puras)
src/js/money-input.js          máscara dos campos de valor
src/css/mobile.css             ajustes de iPhone / telas pequenas (carregado por último)
src/js/pwa/                    registro do SW + aviso de atualização
src/js/*.js                    telas do app (do projeto original)
src/vendor/                    Chart.js, Font Awesome e Poppins locais (offline)
```

## Regra de ouro ao mexer no código

Todo arquivo novo em `src/` entra automaticamente no cache (o build lista tudo). Use **caminhos relativos** (`./`, `css/...`), nunca começando com `/`, porque o site vive em `/NOME-DO-REPO/`.
