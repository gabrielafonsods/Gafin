# Gafin

<<<<<<< HEAD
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
| `src/sw.js` | Guarda todos os arquivos do app em um cache **por versão** (`gafin-app-<BUILD_ID>`). Baixa ignorando o cache HTTP do GitHub Pages (que segura arquivos por 10 min) e confere o hash; se algo vier errado, a instalação falha e a versão antiga continua funcionando. **Não ativa sozinho**: espera o usuário aceitar. |
| `src/js/pwa/update-manager.js` | Registra o SW com `updateViaCache: 'none'` e procura versão nova ao abrir, ao voltar ao primeiro plano (o iOS quase nunca "reabre" o app, só retoma), ao voltar a internet e a cada 30 min. |
| `src/js/pwa/boot.js` + `update-ui.js` | Mostram o aviso. Ficam **fora** do `main.js` de propósito: se uma versão com bug quebrar o app, o aviso ainda aparece e entrega a correção. |
| Perfil → Aplicativo e Backup | Mostra a versão instalada e tem o botão "Verificar atualizações". |

## Garantias para os dados

- O banco se chama `gafin` e esse nome nunca muda.
- O `sw.js` **nunca** toca em IndexedDB; só apaga caches `gafin-app-*` de versões antigas.
- Único código que apaga dados: "Apagar todos os meus dados" (Perfil), com confirmação digitando `APAGAR`.
- Mudou a estrutura do banco? **Não apague nada**: adicione uma migration no final de `src/js/db/migrations.js` (há um exemplo comentado). Cada migration roda numa transação única: se der erro, o navegador desfaz tudo e o banco continua como estava.
- O app pede `navigator.storage.persist()`. Mesmo assim, o iOS pode despejar dados de sites em casos extremos (pouco espaço). Por isso existe **Exportar/Restaurar backup** no Perfil. Exporte de vez em quando.

## Estrutura

```
.github/workflows/deploy.yml   deploy automático no GitHub Pages
scripts/build.mjs              build + carimbo do Service Worker
scripts/dev-server.mjs         servidor local (npm run dev)
src/index.html
src/manifest.webmanifest
src/sw.js                      modelo do Service Worker (carimbado no build)
src/js/db/                     IndexedDB: migrations, abertura, repositório
src/js/pwa/                    registro do SW + aviso de atualização
src/js/*.js                    telas do app (do projeto original)
src/vendor/                    Chart.js, Font Awesome e Poppins locais (offline)
```

## Regra de ouro ao mexer no código

Todo arquivo novo em `src/` entra automaticamente no cache (o build lista tudo). Use **caminhos relativos** (`./`, `css/...`), nunca começando com `/`, porque o site vive em `/NOME-DO-REPO/`.
=======
Controle financeiro pessoal — PWA offline-first, feito para uso principal no iPhone.

**Gafin** = **Ga**briel + **Fin**anceiro. _"Seu dinheiro, sob controle."_

## Stack

Vue 3 + TypeScript + Vite + IndexedDB + PWA, hospedado gratuitamente no GitHub Pages. Sem backend, sem serviços pagos.

## Rodando localmente

```bash
npm install
npm run dev
```

Abra o endereço mostrado no terminal (geralmente `http://localhost:5173`).

## Build de produção

```bash
npm run build
npm run preview   # para conferir o build antes de publicar
```

## Deploy no GitHub Pages

1. Crie um repositório no GitHub chamado `gafin` (ou ajuste `REPO_NAME` em `vite.config.ts` se usar outro nome).
2. Suba o código para a branch `main`.
3. Em **Settings → Pages**, em "Build and deployment", selecione **Source: GitHub Actions**.
4. O workflow em `.github/workflows/deploy.yml` builda e publica automaticamente a cada push em `main`.

O app ficará disponível em `https://SEU_USUARIO.github.io/gafin/`.

## Instalando no iPhone

Abra a URL publicada no Safari → toque em **Compartilhar** → **Adicionar à Tela de Início**.

## Estrutura de pastas

```text
src/
├── assets/            estilos globais e tokens de design
├── components/        componentes visuais reutilizáveis
├── layouts/           layout principal (shell + navegação)
├── views/             páginas, organizadas por seção do menu
├── router/            rotas (Vue Router, hash history)
├── database/          schema, conexão e repositórios do IndexedDB
├── services/          lógica de negócio futura (fora dos componentes)
├── types/             tipos compartilhados que não pertencem ao schema
└── utils/             helpers puros (ex.: formatação de moeda)
```

## Status

Fundação inicial do projeto: navegação, layout, PWA e camada de persistência
prontos. Funcionalidades financeiras completas (transações, cartões,
faturas, investimentos) serão implementadas nas próximas etapas.
>>>>>>> origin/main
