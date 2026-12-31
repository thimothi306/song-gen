# 🎶 Telugu Song Sheet Generator (A4 – Print Ready)

A clean and fast web tool to generate Telugu church song sheets for printing.
Add songs → reorder → auto-fit → print in perfect A4 layout.

🔗 Live Demo: https://livinghope-songsheetgen.netlify.app/

## Features

- Add songs with multiline lyrics
- Auto title from first lyric line
- Drag & drop reorder
- Edit & delete songs
- LocalStorage auto-save
- 1 or 2 column layout
- Adjustable font size & line height
- Auto-fit songs into selected number of pages
- A4 print-optimized (no margins / clean layout)

## Service list import

The import section is at the top of `index.html`. Upload a photo of the service list and it is read automatically (Telugu/English OCR in the browser with Tesseract.js), then sorted into date, songs, message and offering. Each song gets a search button and a box to paste lyrics; reviewed songs are added straight to the sheet.

The image is read up to **3 times** with different reading settings, and any line a pass missed is added in its place. Reading stops early when a check finds nothing new. You can also paste a screenshot with **Ctrl+V**.

You don't need an image: type or paste song names (one song, or many, one per line) in **✍️ Or type / paste song names** and click **🔎 Find these songs**. They are added to the current list (songs already there are skipped) and searched straight away.

Every song you add is saved in a **song library** in the browser. Next time the same song appears in a service list, its lyrics are filled in automatically (matching tolerates small OCR mistakes). Use **Backup / Restore** to save the library as a file or move it to another device. OCR needs an internet connection the first time to load the language data.


## Automatic lyrics search (lyrics helper)

Websites cannot search Google by themselves, so a small helper runs on your PC and uses your installed Chrome (Playwright) to:
1. search each song on DuckDuckGo (Google blocks automated searches with a CAPTCHA),
2. open the first good result,
3. read the Telugu lyrics block and send it back to the page.

**Start it:** double-click `start-lyrics-helper.bat` (first time it runs `npm install`). It opens http://localhost:3000. Keep the black window open.
Needs: [Node.js](https://nodejs.org) and Google Chrome (or Edge).

After an image is read, lyrics for all songs are searched automatically. You can also click **🤖 Find all lyrics automatically**. After each round the list is checked again: songs still without lyrics are searched again with different search words and more results, up to **3 rounds**. Songs still missing at the end are listed by name. Each card shows the source website — always check the lyrics before printing.

## Project Structure

```
/
├── index.html               # Main application (importer + generator: UI + JS + CSS)
├── lyrics-server.js         # Lyrics helper (search + read lyrics with Playwright)
├── start-lyrics-helper.bat  # Double-click to start the helper on Windows
├── package.json             # Helper dependency (playwright-core)
└── sitemap.xml              # For SEO (Netlify)
```

## How to Run Locally

No server required. Open `index.html` in a browser.

## How It Works

- Songs in the generator are stored in localStorage
- HTML5 drag-and-drop is used for sorting
- Dynamic page generation is handled through JavaScript
- Auto-fit logic chooses font size based on song count and target pages
- Print view uses a hidden container and print CSS
