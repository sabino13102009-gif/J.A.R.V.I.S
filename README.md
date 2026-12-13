# J.A.R.V.I.S. PWA (interface)

Rosto do J.A.R.V.I.S.: chat com streaming, conversa por voz, histórico, memória, projetos, ferramentas e configurações.
**Não executa nada no Windows** — tudo passa pelo **J.A.R.V.I.S. CORE** (projeto `JARVIS-CORE`), que roda no seu PC.
HTML + CSS + JavaScript puro (módulos ES), sem build, sem dependências, sem CDN.

## Publicar no GitHub Pages
1. Crie um repositório (ex.: `jarvis-pwa`) e envie o conteúdo desta pasta para a branch `main`.
2. Em **Settings → Pages → Build and deployment → Source**, escolha **GitHub Actions**. O workflow `.github/workflows/pages.yml` publica a cada `push`.
3. Seu endereço será `https://SEU-USUARIO.github.io/jarvis-pwa/`. **Use exatamente essa URL no instalador do CORE** (campo "URL do PWA"); dela o CORE tira a *origem* permitida (`https://SEU-USUARIO.github.io`).
4. Abra a URL no Edge/Chrome → menu → **Instalar J.A.R.V.I.S.** (PWA instalado).

Atualizar a interface = `git push`. O CORE não precisa ser reinstalado (o contrato é versionado: `API_VERSION` em `js/version.js` × `api_version` do CORE).
Ao publicar uma versão nova, altere **juntos** `PWA_VERSION` (`js/version.js`) e `VERSION` (`sw.js`) para o navegador atualizar o cache.

## Primeiro uso
1. O CORE precisa estar rodando (ícone na bandeja).
2. Ao abrir o PWA, o navegador pergunta se a página pode acessar **a rede local/este computador** → **Permitir** (exigência do Chrome/Edge — *Local Network Access*). Se negar: cadeado → Configurações do site → permitir.
3. Pareamento: no PC, bandeja → **Parear novo dispositivo…** (ou o instalador faz isso ao final). Um código de 8 caracteres, válido por 5 min e de uso único, aparece; o PWA é aberto com o código e pareia sozinho (ou digite o código na tela "Parear dispositivo").
4. Pronto: o chip mostra **CORE ONLINE**.

## Escuta contínua: diga "Jarvis" (sem clicar)
Na tela Conversa, ligue **Escuta "Jarvis"** (fica lembrado). O PWA ouve o microfone, detecta fala e envia cada trecho ao seu CORE, que transcreve **localmente** com um modelo leve (Whisper `base`, ajustável em `JARVIS_WAKE_MODEL`). Só age quando ouve o nome:
- *"Jarvis, abra o bloco de notas"* → executa na hora (ações sensíveis ainda pedem aprovação no cartão).
- *"Jarvis"* sozinho → apita e espera o comando (7 s).
A resposta é falada pela voz local e a escuta pausa enquanto ele fala. Nada de áudio sai do seu computador.
Requisitos e limites: o CORE precisa ter **faster-whisper** (instalador gerado com `build.ps1 -WithWhisper`) e "comandos de voz" ativado em Configurações; o 1º uso pede permissão do microfone, e após reabrir o app o navegador pode exigir **um toque na tela** para liberar o áudio. O microfone fica aberto enquanto a escuta estiver ligada (o navegador mostra o indicador). Não é detecção "sempre ligada" de baixo consumo: cada fala audível é transcrita, então há uso de CPU em ambientes barulhentos. O Whisper pode errar o nome (o PWA aceita variações como Jarbas/Garvis).

## Estados exibidos
Conectando ao CORE · CORE online · CORE offline · Pensando · Pesquisando · Consultando memória · Executando ferramenta · Aguardando aprovação · Falando. Se o CORE estiver indisponível, a tela informa que não foi possível conectar ao cérebro do J.A.R.V.I.S. e tenta de novo sozinha (backoff até 15 s).

## Segurança do PWA
- Só conversa com `127.0.0.1`/`localhost` (o endereço do CORE é validado; um link malicioso não consegue apontar o token para outro servidor).
- Token de dispositivo no `localStorage` (revogável no CORE e em Configurações → Dispositivos). CSP restrita (sem scripts/estilos inline, sem `eval`), e todo texto vindo da IA/web é inserido com `textContent`.
- Service worker só guarda a "casca" do app; nunca requisições ao CORE nem conversas.
- Ações sensíveis continuam exigindo **aprovação explícita** no cartão (com diff/comando exato e `CONFIRMAR` para risco alto).

## Desenvolvimento local
```
python -m http.server 8080      # nesta pasta
```
e, no CORE, `JARVIS_DEV=true` no `.env` (libera `http://localhost:<porta>` como origem). Em `localhost` o Chrome não pede a permissão de rede local.
