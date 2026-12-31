# ONEHELP AI — YOUR GLOBAL TECHNOLOGY HELPER

Global multilingual technology assistant. Ask anything about phones, computers,
internet, software, coding, websites, cybersecurity and AI tools — get simple,
step-by-step help in your language (100 languages).

## Run (Termux / any computer)

```bash
npm install
cp .env.example .env
# edit .env and put your Gemini API key (never share it, never commit .env)
npm start
```

Open http://localhost:3000

## Speed (v5)
- Streaming replies: words appear as the AI writes them.
- Fastest model first (`gemini-3.5-flash-lite`), then `gemini-3.8-flash`, then `gemini-flash-latest` as fallback.
- The retired 2.x flash models were removed in v5 (Google returns 404 for new users).
- Short prompt, 800 max output tokens.

## Security
- Gemini API key lives only in server environment variable `GEMINI_API_KEY`.
- `.env` is in `.gitignore` — never upload it to GitHub.
- Rate limiting and input validation on the server.

## Structure
```
onehelp-ai/
├── public/ (index.html, style.css, script.js)
├── server.js
├── package.json
├── .env.example
├── .gitignore
└── README.md
```
