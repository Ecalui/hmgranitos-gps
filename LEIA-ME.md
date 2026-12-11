# HMGRANITOS GPS — Supabase + GitHub Pages (offline-first)

## Ficheiros

| Ficheiro | Para que serve |
|---|---|
| `index.html` | A app (versão adaptada: ids únicos, login Supabase, sem credenciais no código) |
| `sync.js` | Sincronização localStorage ↔ Supabase (offline-first) |
| `supabase-config.js` | URL e chave pública do teu projeto (**preencher**) |
| `vendor/supabase.js` | Biblioteca supabase-js 2.119.2 (servida localmente para funcionar offline) |
| `schema.sql` | Tabelas + segurança (RLS) |
| `migrar.html` | Exportar/importar TODOS os dados locais entre domínios |

Os teus `sw.js`, manifest e ícones juntam-se na mesma pasta.

---

## Passo 1 — Criar o projeto
1. supabase.com/dashboard → **New project**.
2. Nome `hmgranitos-gps`; gerar e **guardar** a Database password; região mais perto
   (South Africa/Cape Town, ou Europa).
3. Esperar 1–2 min.

## Passo 2 — Criar as tabelas
SQL Editor → New query → colar o `schema.sql` → Run → "Success".
Verificar (nova query):
```sql
select tablename, rowsecurity from pg_tables
where schemaname='public' and tablename in ('viagens','oficina','rotas_custom','ajustes_blocos');
```
Devem aparecer 4 linhas com `rowsecurity = true`. **Nunca desligues o RLS.**

## Passo 3 — Utilizadores
1. Authentication → Users → Add user → Create new user: email + palavra-passe forte,
   marcar **Auto Confirm User**. Um utilizador por pessoa.
2. Authentication → Sign In / Providers → **desligar "Allow new users to sign up"**
   (mantém o provider Email ativo).
3. Em Users, a coluna "Confirmed at" tem de estar preenchida.

## Passo 4 — URL e chave
1. **Connect** (topo) → copiar a **Project URL** (`https://xxxx.supabase.co`).
2. Settings → **API Keys** → separador *Publishable and secret API keys*
   (se aparecer "Create new API keys", carregar) → copiar a **Publishable key** (`sb_publishable_…`).
   Alternativa: a chave legacy `anon` (`eyJ…`) ainda funciona.
3. Colar no `supabase-config.js`:
```js
window.HM_SUPABASE = {
  url:     'https://xxxx.supabase.co',
  anonKey: 'sb_publishable_xxxxxxxx'
};
```
**NUNCA** usar a `sb_secret_…` nem a `service_role` — dão acesso total e ignoram o RLS.

## Passo 5 — GitHub Pages
1. GitHub → New repository (ex.: `hmgranitos-gps`). Nota: Pages em repositório privado exige plano pago.
2. Carregar para a raiz: `index.html`, `sync.js`, `supabase-config.js`, `migrar.html`,
   `vendor/supabase.js`, e os teus `sw.js`, manifest e ícones.
   (Não carregar `schema.sql` nem este guia, se não quiseres — não é necessário.)
3. Settings → Pages → Source: *Deploy from a branch* → `main` / `(root)` → Save.
4. Esperar 1–2 min; o endereço aparece em Settings → Pages
   (`https://TEUUSER.github.io/hmgranitos-gps/`).

## Passo 6 — Migrar os dados que já tens
O localStorage é **por domínio**: no endereço novo a app começa vazia.
1. No sítio onde usas a app hoje, abre `migrar.html` (se for um ficheiro no PC, põe-no na mesma pasta)
   → **Exportar tudo** → grava `HM_tudo_AAAA-MM-DD.json`. Guarda também este ficheiro como backup.
2. No site novo: abre `…/migrar.html` → **Importar** → escolhe o ficheiro.
3. Abre a app, entra com o email e palavra-passe criados no Passo 3.
   O primeiro login envia tudo para o Supabase. O indicador no canto inferior esquerdo
   passa a **"Sincronizado"**.
4. Confirma no Supabase (Table Editor) que as tabelas têm as linhas.
5. Migra a partir de **um só dispositivo**. Nos outros, entra com o localStorage vazio
   (a app descarrega os dados do servidor). Se um 2.º dispositivo já tiver dados, a app
   pergunta: Juntar (pode duplicar) ou Descartar o local.

## Service worker (o teu)
- Acrescentar ao precache: `index.html`, `sync.js`, `supabase-config.js`, `vendor/supabase.js`.
- **Não** guardar em cache pedidos a `*.supabase.co`:
```js
self.addEventListener('fetch', e => {
  if (new URL(e.request.url).hostname.endsWith('supabase.co')) return;
  /* ... a tua lógica ... */
});
```
- Mudar a versão do cache sempre que atualizares ficheiros.
- No `<head>` do `index.html` há links para `manifest.webmanifest`, `favicon.svg`,
  `apple-touch-icon-180.png` e `register('sw.js')`. Ajusta os nomes aos teus ficheiros.

## Como funciona (resumo)
- A app continua a gravar no localStorage. O `sync.js` compara com uma "fotografia" do que o
  servidor já tem e envia só as diferenças quando há rede; depois traz as mudanças dos outros.
- Sem rede: tudo fica local e é enviado quando voltar.
- Sincroniza: ao guardar, ao voltar à aba, quando a rede volta e de 5 em 5 minutos.
- Conflitos: ganha a última alteração a sincronizar.
- Proteções: confirma antes de apagar em massa no servidor, e antes de aceitar do servidor
  muito menos dados do que o dispositivo tem.
- O botão "sair" no indicador termina a sessão (avisa se houver alterações por enviar).

## Problemas comuns
| Sintoma | Causa provável |
|---|---|
| "Email ou palavra-passe incorrectos" | Utilizador sem "Auto Confirm", ou palavra-passe errada |
| Indicador "Só local" | `supabase-config.js` por preencher ou `vendor/supabase.js` não carregou |
| "Erro de sync" (passar o rato mostra a mensagem) | RLS/permissões (reexecutar `schema.sql`), URL/chave erradas, ou sem rede |
| Dados antigos depois de atualizar | O service worker está a servir cache velha — mudar versão do cache |
| App abre vazia no site novo | Falta o Passo 6 (importar no domínio novo) |
| Projeto "pausado" | Plano Free pausa após ~1 semana sem uso — Restore no painel |

## Segurança
- A chave publishable/anon pode estar no GitHub; quem protege os dados é o **RLS + login**.
- Registo público desligado; utilizadores criados só por ti.
- Credenciais antigas do código (`hmgranitos2026`/`gps123456`) foram removidas;
  se o HTML antigo esteve público, considera-as comprometidas.
- Faz backup regularmente (botão da app e/ou exportar tudo no `migrar.html`).


---

## Problemas conhecidos

**"Erro de sync · N por enviar" e o dashboard a 0** — o localStorage do browser tem um limite (~5 M de caracteres).
Com mais de ~10 000 viagens, a versão inicial do `sync.js` ultrapassava-o. A versão actual guarda os conjuntos
grandes num formato compacto (cabem ~30 000 viagens). Se um dia se aproximar desse limite, o passo seguinte é
mudar o armazenamento local para IndexedDB.

**Apareceu "Vai apagar N registos no servidor"** — se NÃO apagaste nada de propósito, carrega em **Cancelar**.

**Clicar no indicador vermelho** mostra a mensagem exacta do erro.

**Nunca uses "Limpar dados do site" num dispositivo com alterações por enviar** (apaga o localStorage).

**Instalar a app / offline** — `sw.js` + `manifest.webmanifest` + ícones têm de estar na RAIZ do repositório (ao lado do `index.html`).
O botão "Instalar" não aparece em janelas anónimas. No iPhone: Safari → Partilhar → Adicionar ao ecrã principal.
Para forçar todos os dispositivos a renovar a cache, muda `VERSION` no `sw.js`.
