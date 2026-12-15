# J'es bonnen

Bonnen en facturen fotograferen of toevoegen, er een toelichting voor de accountant bij zetten en per periode één PDF maken met één bon per pagina. Alles staat op de iPhone zelf; er gaat niets naar een server.

## Wat de app doet

- Een foto maken van een kassabon, of een screenshot of PDF-factuur toevoegen (meerdere tegelijk kan).
- De bon wordt automatisch uitgesneden. Met de hoeken en randen pas je de uitsnede aan, en je kunt het beeld draaien.
- De bon wordt opgeslagen in grijstinten, met wit papier en scherpe tekst, en verkleind tot ongeveer 50 à 150 kB. Grote gescande PDF's worden automatisch kleiner gemaakt; PDF's met tekst blijven zoals ze zijn.
- Tekstherkenning op de telefoon (Nederlands) vult datum, winkel en bedrag in. Alles is aan te passen.
- Een toelichting van maximaal 255 tekens, ook later toe te voegen. Inspreken kan met de microfoon op het toetsenbord.
- Per bon een kostencategorie: Licenties en software, Hardware, Auto, Representatie horeca en relaties, Kantoorartikelen, Advies, Verzekeringen, Telecom, Overige bedrijfskosten of Uitbesteed werk. De app stelt er een voor op basis van de tekst op de bon.
- Per bon het btw-tarief: 21%, 9%, 0% of gemengd (met de btw-bedragen per tarief). De app leest btw-regels zoals ‘BTW 9% over 18,96 1,71’ zelf van de bon. Daarnaast het zakelijke deel (bijvoorbeeld 50% voor een telefoon die je ook privé gebruikt) en of de btw terug te vragen is.
- De lijst staat per kwartaal in volgorde van datum. Met ‘Volgorde’ verschuif je bonnen; ‘Alles op datum’ zet de volgorde terug.
- Zoeken in toelichting, winkel, bedrag en de tekst op de bon. Twee snelle filters: zonder toelichting en niet verstuurd.
- ‘Accountant’ maakt twee bestanden voor dezelfde periode, met datum en tijd in de naam:
  - een PDF met vooraan het rapport voor de boekhouder (terug te vragen btw, fiscaal aftrekbare kosten, btw per tarief, kosten per categorie en de uitgangspunten), een overzicht van alle bonnen en daarna één bon per A4-pagina met behouden verhoudingen;
  - een Excel-bestand met het werkblad Rapport (samenvatting) en het werkblad Bonnen (per bon de btw per tarief, het zakelijke deel, de terug te vragen btw en het aftrekbare deel). De totalen zijn formules.
- Via ‘Delen of bewaren’ stuur je beide bestanden met Mail of bewaar je ze in een map in Bestanden.
- Na het versturen markeer je de bonnen als verstuurd. Daarmee begint het overzicht van wat nog niet verstuurd is weer bij nul. Verstuurde bonnen ruim je op na een instelbare termijn (standaard 3 kwartalen, of direct na afloop van het kwartaal), of meteen via Instellingen. De app vraagt altijd eerst om bevestiging en ruimt nooit iets op dat nog niet verstuurd is.
- Een back-up is een gewoon ZIP-bestand: de bonnen als JPEG en PDF, de gegevens in `bonnen.json`. Terugzetten kan in de app, bijvoorbeeld op een nieuwe telefoon.
- Na één keer openen met internet werkt de app ook offline.

## Hoe het rapport rekent

De instellingen onder Belasting bepalen de berekening: btw-plichtig, kleineondernemersregeling (KOR) of vrijgesteld; eenmanszaak/vof of bv; auto van de zaak of privéauto. Uitgangspunten (2026):

- Btw op zakelijke kosten is terug te vragen als voorbelasting. Bij de KOR of bij vrijgestelde prestaties niet; dan telt de btw mee als kosten.
- Btw op eten en drinken in de horeca (categorie Representatie horeca en relaties) is niet terug te vragen. Voor relatiegeschenken waarop de btw wel terug te vragen is, zet je bij die bon ‘Btw terugvragen’ aan.
- Representatie, eten en drinken zijn voor 80% aftrekbaar (eenmanszaak of vof) of 73,5% (bv). De boekhouder kan in plaats van de 80% de drempel van € 5.700 toepassen.
- Privéauto: de autokosten zijn niet aftrekbaar van de winst (de boekhouder rekent met de kilometervergoeding), maar de btw over gebruik en onderhoud wel voor het zakelijke deel. Zet het zakelijke deel op het percentage zakelijke kilometers.
- Bedrijfsmiddelen vanaf € 450 (excl. btw) staan apart onder Investeringen: die schrijft de boekhouder af.
- Bij bonnen die deels privé zijn, telt alleen het zakelijke deel mee.

De app rekent een voorstel uit; de boekhouder controleert en beslist.

## Belangrijk: de bewaarplicht

De app is de werkvoorraad, niet het archief. Het bewijs voor de Belastingdienst is de PDF die naar de accountant gaat. Bewaar die zeven jaar, bijvoorbeeld in een vaste map in iCloud Drive, zoals `Bonnen/2026`.

Wil Helen de papieren bonnen na het scannen weggooien, stem dat dan af met de accountant. Volgens de Belastingdienst mag een scan het origineel vervangen als hij volledig en juist is (ook de achterkant als daar iets relevants op staat) en de hele bewaartermijn leesbaar beschikbaar blijft.

## Online zetten (eenmalig, ongeveer 10 minuten)

De app bestaat uit vaste bestanden en moet via https bereikbaar zijn. Gratis via GitHub Pages:

1. Maak een gratis account op github.com en een nieuwe repository, bijvoorbeeld `bonnen`, met zichtbaarheid Public. GitHub Pages is gratis voor publieke repositories; er staan alleen programmabestanden in, nooit bonnen.
2. Kies ‘Add file’ → ‘Upload files’ (of in een lege repository ‘uploading an existing file’). Selecteer alle bestanden uit deze map in één keer (Cmd+A op een Mac, Ctrl+A op Windows) en sleep ze erin, of kies ze via ‘choose your files’. Er zijn geen submappen: alle bestanden horen naast `index.html`. Kies ‘Commit changes’.
3. Ga naar Settings → Pages. Kies bij Source ‘Deploy from a branch’, branch `main`, map `/ (root)`, en klik op Save.
4. Na een paar minuten staat de app op `https://<gebruikersnaam>.github.io/bonnen/`.

Andere mogelijkheden zijn Netlify of Cloudflare Pages (map uploaden), of een eigen webserver met https.

## Installeren op de iPhone

1. Open de link in Safari.
2. Tik op Deel (het vierkantje met de pijl) → ‘Zet op beginscherm’ → ‘Voeg toe’.
3. Open de app voortaan via het icoon op het beginscherm, vanaf de eerste bon. De app op het beginscherm heeft een eigen opslag, los van Safari: wat je in Safari invoert, zie je daar niet terug. Verhuizen kan met een back-up.
4. Open de app één keer met internet. Dan staat alles op de telefoon, ook de tekstherkenning (ongeveer 14 MB), en werkt hij daarna ook offline.

## Werkwijze voor Helen

- Direct na het afrekenen: ‘Foto’, uitsnede controleren, ‘Bewaar’, toelichting typen of inspreken. De toelichting kan ook later.
- Een digitale bon of factuur: ‘Toevoegen’ en kies uit Foto's (screenshot) of Bestanden (PDF).
- Eens per kwartaal of per maand: ‘Accountant’, kies ‘Alles wat nog niet verstuurd is’ of een kwartaal, en tik op ‘Maak PDF en Excel’. Kies ‘Delen of bewaren (PDF en Excel)…’ om ze te mailen, en nog een keer met ‘Bewaar in Bestanden’ om ze in de archiefmap te zetten. Tik daarna op ‘Markeer als verstuurd’.
- Eens per maand een back-up: Instellingen → ‘Back-up maken’ → bewaren in Bestanden of iCloud Drive.

## Privacy

Alles blijft op de telefoon. De bonnen staan in de opslag van de app (IndexedDB), de tekstherkenning (Tesseract) draait op het toestel en de PDF wordt op het toestel gemaakt. De app maakt geen verbinding met andere servers; het enige netwerkverkeer is het laden van de app zelf vanaf de eigen site.

## Technische opzet

Alle bestanden staan bewust in één map, zodat uploaden via de browser niet mis kan gaan. Er zijn 36 bestanden.

| Bestand | Rol |
|---|---|
| `index.html`, `app.css` | Schermen en opmaak; `index.html` meldt ook welke bestanden ontbreken als de app niet start |
| `app.js` | Lijst, bijsnijden, detailscherm, volgorde, export, opruimen, back-up |
| `db.js` | Opslag in IndexedDB (stores `items`, `files`, `thumbs`, `settings`) |
| `imaging.js` | Automatisch uitsnijden, draaien, grijstinten, wit papier, JPEG |
| `ocr.js` | Tekstherkenning in een wachtrij (Tesseract.js, Nederlands) |
| `parse.js` | Herkennen van datum, bedrag en winkel; kwartalen en opruimregel |
| `pdfin.js` | PDF's inlezen, tonen en zo nodig verkleinen (pdf.js) |
| `pdfout.js` | De PDF voor de accountant maken (pdf-lib) |
| `zip.js` | Back-up als ZIP (zonder compressie) |
| `fiscaal.js` | Kostencategorieën en de rekenregels voor btw en aftrekbare kosten |
| `rapport.js`, `xlsx.js` | Het btw- en kostenrapport als Excel-bestand |
| `sw.js`, `manifest.webmanifest`, `icon-*.png` | Offline werken, updates, installeren en het icoon |
| `pdf-lib.min.js` | pdf-lib 1.17.1 |
| `pdf.min.mjs`, `pdf.worker.min.mjs`, `*.wasm`, `*_nowasm_fallback.js` | pdf.js 6.5.438 |
| `tesseract.min.js`, `tesseract-worker.min.js`, `tesseract-core-*.wasm.js`, `nld.traineddata.gz` | Tesseract.js 7.0.0 met core 7.0.0 en de Nederlandse taaldata `4.0.0_best_int` |
| `LICENTIES.txt` | Licenties van deze bibliotheken (MIT en Apache 2.0) |

Gegevens per bon (store `items`): `id`, `kind` (`image` of `pdf`), `date` (JJJJ-MM-DD), `supplier`, `amountCents`, `annotation` (maximaal 255 tekens), `text` (herkende tekst), `pos` (volgorde), `exportedAt`, `exportName` en een paar statusvelden. Het bestand zelf staat in `files`, een kleine voorvertoning in `thumbs`.

Opruimregel: een bon blijft staan tot en met het derde kwartaal na het kwartaal van de bon (bij de standaardinstelling van 3). Een bon uit Q1 2027 kan dus vanaf 1 januari 2028 weg, en alleen als hij verstuurd is.

Een nieuwe versie uitrollen: pas de bestanden aan, verhoog `VERSION` in `sw.js` (en voor de weergave in `app.js`) en upload. De app meldt dan ‘Er is een nieuwe versie’ met de knop ‘Vernieuwen’.

Lokaal testen: start `python3 -m http.server 8000` in deze map en open `http://localhost:8000`.

## Bekende beperkingen

- Er is geen automatische perspectiefcorrectie. Fotografeer de bon recht van boven, het liefst op een donkere ondergrond; dan werkt het automatische uitsnijden het best.
- Tekstherkenning is een hulpmiddel. Controleer datum en bedrag; logo's en sterk vervaagde bonnen worden niet altijd goed gelezen.
- PDF's met een wachtwoord kunnen niet worden ingelezen. Maak daarvan een screenshot.
- De app is getest in Chrome op het schermformaat van een iPhone 13, niet op een echte iPhone. Probeer camera, tekstherkenning en delen via Mail eerst zelf op de iPhone voordat Helen hem in gebruik neemt.
