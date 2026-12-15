# Memora Recap

Aplicação web de retrospectiva pessoal de fotos, locais e trilhas sonoras no formato de Stories, inspirada em experiências como Spotify Wrapped e YouTube Recap.

Desenvolvida em HTML5, CSS3 e JavaScript modular puro (sem frameworks ou dependências externas no frontend) com servidor local em PowerShell.

## Funcionalidades

- **Tela inicial e demonstração interativa:** prévia visual na página inicial e modo de demonstração completo com fotos reais de viagem.
- **Autenticação e persistência local:** cadastro e login com hash PBKDF2 + salt no servidor, sessões via cookie `HttpOnly`, proteção contra força bruta (rate limit), banner de cookies e painel administrativo restrito.
- **Leitura inteligente de metadados das fotos:**
  - Extração de data original via EXIF (JPEG, PNG e WebP), XMP e padrões de nome de arquivo (WhatsApp, Android, Telegram), com edição manual rápida no estúdio.
  - Leitura de coordenadas GPS com geocodificação reversa automática via OpenStreetMap (Nominatim) e fallback offline.
- **Curadoria e enquadramento automático:**
  - Pontuação visual automática (0 a 100) baseada em iluminação, saturação, contraste e resolução, além de marcação manual de fotos favoritas e foto tema.
  - Detecção automática de ponto focal para preservar rostos em recortes e proporção adaptativa para fotos verticais.
- **Trilha sonora integrada:**
  - Sugestão automática de músicas por categoria/clima com prévia oficial em áudio real.
  - Suporte a links do YouTube e Spotify ou upload de arquivo de áudio próprio (MP3, M4A, WAV, OGG).
- **Player interativo de Recap:**
  - Fundo desfocado dinâmico gerado a partir da foto tema escolhida.
  - Clique para pausar/retomar (ou tecla `Espaço`), controle de volume, clique fora para fechar.
  - Blocos de locais/eventos expansíveis para visualizar as fotos de cada lugar diretamente no slide.
  - Visualizador de fotos em tela cheia (lightbox) com navegação por setas e teclado.
  - Frase final personalizada e exportação do card resumo em PNG.

## Estrutura do Projeto

```text
MemoraRecap/
├── index.html          # Estrutura das telas, estúdio e player de Recap
├── serve.ps1           # Servidor HTTP local, API REST, autenticação e proxy de geocodificação/áudio
├── styles/
│   └── main.css        # Estilos, tema escuro, animações e responsividade
├── js/
│   ├── app.js          # Fluxo principal, autenticação, estúdio e gestão de Recaps
│   ├── exif.js         # Leitura de EXIF/XMP/datas, GPS, ponto focal e análise visual
│   ├── music.js        # Player de áudio real, prévias e parser de YouTube/Spotify
│   ├── recap.js        # Motor do player Stories, estatísticas, demonstração e exportação PNG
│   ├── security.js     # Validação de arquivos (magic bytes), sanitização e força de senha
│   └── storage.js      # Comunicação com as rotas da API do servidor
└── assets/
    └── demo/           # Fotos usadas na demonstração e prévia inicial
```

## Como Executar Localmente

### Pré-requisitos
- Windows com PowerShell 5.1 ou superior (nenhuma instalação adicional necessária).

### Passo a passo

1. Clone o repositório:
   ```powershell
   git clone https://github.com/C-Bucher/MemoraRecap.git
   cd MemoraRecap
   ```

2. Inicie o servidor local:
   ```powershell
   powershell -ExecutionPolicy Bypass -File .\serve.ps1 -Port 8080
   ```

3. Acesse no navegador:
   ```text
   http://localhost:8080/
   ```

## Dados Locais e Segurança

- Na primeira execução, o servidor cria a pasta local `data/` contendo `db.json` (contas, sessões e Recaps salvos) e `admin-credentials.txt` (credenciais da conta administrativa inicial com senha forte aleatória).
- O acesso direto à pasta `data/` e ao arquivo `serve.ps1` via navegador é bloqueado com HTTP `403`.
- A pasta `data/` está listada no `.gitignore` para evitar o envio acidental de credenciais ou dados pessoais para o repositório.

## Licença

Este projeto está licenciado sob a [Licença MIT](LICENSE).
