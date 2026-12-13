// ==UserScript==
// @name                WME Geometries
// @version             2026.12.07.001
// @description         Import and manage reference geometry overlays in Waze Map Editor (GeoJSON, GML, WKT, KML, GPX).
// @description:pt-BR   Importe e gerencie camadas de referência no Waze Map Editor (GeoJSON, GML, WKT, KML, GPX).
// @description:es      Importe y gestione capas de referencia en Waze Map Editor (GeoJSON, GML, WKT, KML, GPX).
// @description:pl      Importuj geometrie i zarządzaj warstwami referencyjnymi w Waze Map Editor (GeoJSON, GML, WKT, KML, GPX).
// @match               https://www.waze.com/*/editor*
// @match               https://www.waze.com/editor*
// @match               https://beta.waze.com/*
// @exclude             https://www.waze.com/*user/*editor/*
// @require             https://cdn.jsdelivr.net/npm/@tmcw/togeojson@7.1.1/dist/togeojson.umd.min.js
// @require             https://cdn.jsdelivr.net/npm/@terraformer/wkt@2.2.1/dist/t-wkt.umd.min.js
// @require             https://cdn.jsdelivr.net/npm/gml2geojson@0.0.7/dist/gml2geojson.min.js
// @require             https://cdn.jsdelivr.net/npm/@turf/turf@7/turf.min.js
// @require             https://greasyfork.org/scripts/24851-wazewrap/code/WazeWrap.js
// @require             https://cdn.jsdelivr.net/npm/@placemarkio/geojson-rewind@1.0.2/dist/rewind.umd.min.js
// @grant               none
// @author              Timbones
// @contributor         wlodek76
// @contributor         Twister-UK
// @contributor         Karlsosha
// @contributor         paulogustavopi (proposed contribution)
// @namespace           https://greasyfork.org/users/3339
// @run-at              document-idle
// ==/UserScript==
"use strict";
/* global WazeWrap, turf, toGeoJSON, Terraformer, gml2geojson, rewind, GM_info, $ */
// Proposed contribution by paulogustavopi, with AI-assisted development (ChatGPT).
// Keep the official userscript identity; release version is assigned by upstream.
// External parser libraries are provided by the existing userscript @require entries.
type WGLabel = string | null;
type WGRecord = { key: string; fileName: string; fileExt: string; fileContent: string; color: string; createdAt: number; visible: boolean; label: WGLabel };
type WGPosition = number[];
type WGGeometry = {type: "Point"; coordinates: WGPosition} | {type: "LineString"; coordinates: WGPosition[]} | {type: "Polygon"; coordinates: WGPosition[][]};
type WGFeature<G extends WGGeometry = WGGeometry> = {type: "Feature"; geometry: G; properties: Record<string, unknown>; id?: string | number};
type WGTranslationAttr = "textContent" | "title" | "ariaLabel";
type WGTranslated = HTMLElement & {_wgTranslations?: Partial<Record<WGTranslationAttr, [string, string]>>};
type WGColorOption = HTMLButtonElement & {_wgColorName: HTMLSpanElement};
type WGLayer = { id: string; features: WGFeature[]; data?: WGRecord; keys?: string[]; visible?: boolean; mapAdded: boolean; checkboxAdded: boolean; persisted?: boolean; li?: HTMLElement; details?: HTMLDetailsElement; ageLabel?: HTMLSpanElement; colorSelect?: HTMLDetailsElement; colorOptions?: WGColorOption[]; colorCurrentName?: HTMLSpanElement; colorCurrentSwatch?: HTMLSpanElement; colorSwatch?: HTMLSpanElement; layerTitle?: HTMLSpanElement; persistenceNote?: WGTranslated; visibilityButton?: HTMLButtonElement; hiddenNote?: HTMLSpanElement; focusStatus?: HTMLDivElement; clearButton?: HTMLButtonElement };
type WGImportedLayer = WGLayer & {data: WGRecord; keys: string[]};
// Type-only queries preserve the classic userscript (no runtime imports or exports).
// The distributed recursive AsyncWmeSDK alias loses method typing in this bundle.
// Derive only the async methods used here from the exported, typed synchronous SDK.
type WGSyncSDK = import("wme-sdk-typings").WmeSDK;
type WGAsyncMethods<T, K extends keyof T> = {
    [P in K]: T[P] extends (...args: infer A) => infer R ? (...args: A) => Promise<Awaited<R>> : never;
};
type WGSDK = WGAsyncMethods<WGSyncSDK, "getSDKVersion" | "getWMEVersion"> & {
    Map: WGAsyncMethods<WGSyncSDK["Map"], "addLayer" | "removeLayer" | "setLayerVisibility" | "removeAllFeaturesFromLayer" | "addFeatureToLayer" | "zoomToExtent">;
    LayerSwitcher: WGAsyncMethods<WGSyncSDK["LayerSwitcher"], "addLayerCheckbox" | "removeLayerCheckbox" | "isLayerCheckboxChecked" | "setLayerCheckboxChecked">;
    Sidebar: WGAsyncMethods<WGSyncSDK["Sidebar"], "registerScriptTab">;
    Settings: WGAsyncMethods<WGSyncSDK["Settings"], "getLocale">;
    DataModel: { States: WGAsyncMethods<WGSyncSDK["DataModel"]["States"], "getTopState"> };
    Events: WGSyncSDK["Events"];
};
type WGSDKFeature = import("wme-sdk-typings").SdkFeature;
type WGSDKStyleContext = import("wme-sdk-typings").SdkFeatureStyleContext;
// @require supplies these globals at runtime; no bundler or new dependency is needed.
declare const toGeoJSON: Pick<typeof import("@tmcw/togeojson"), "kml" | "gpx">;
declare const Terraformer: Pick<typeof import("@terraformer/wkt"), "wktToGeoJSON">;
declare const rewind: Pick<typeof import("@placemarkio/geojson-rewind"), "rewindFeature">;
declare const turf: {
    flatten(source: import("geojson").GeoJSON): import("geojson").FeatureCollection;
    polygon(coordinates: WGPosition[][], properties: Record<string, unknown>, options: { id?: string | number }): import("geojson").Feature<import("geojson").Polygon>;
};
// These two existing runtime libraries do not ship declarations for the used methods.
declare const gml2geojson: { parseGML(content: string): unknown };
declare const WazeWrap: { Interface: { ShowScriptUpdate(name: string, version: string, notes: string, greasyForkUrl: string, forumUrl: string): void } };
// Installed SDK exports AsyncWmeSDK but its Window factory declaration omits mode.
// Restrict the assertion to this factory boundary; all SDK calls retain official types.
type WGAsyncFactory = (options: { scriptId: string; scriptName: string; mode: "async" }) => WGSDK;
let sdk: WGSDK;
function wgErrorMessage(error: unknown): string { return error instanceof Error ? error.message : String(error); }
window.SDK_INITIALIZED.then(async () => {
    if (!window.getWmeSdk) {
        throw new Error("SDK is not installed");
    }
    sdk = (window.getWmeSdk as unknown as WGAsyncFactory)({
        scriptId: "wme-geometries",
        scriptName: "WME Geometries",
        mode: "async",
    });
    console.log(`[WME Geometries] Async SDK v ${await sdk.getSDKVersion()} on ${await sdk.getWMEVersion()} initialized`);
    await geometries();
}).catch(error => console.error("[WME Geometries] Initialization failed", error));
async function geometries() {
    const GF_LINK = "https://greasyfork.org/en/scripts/8129-wme-geometries";
    const FORUM_LINK = "https://www.waze.com/discuss/t/script-wme-geometries-v1-7-june-2021/291428/8";
    const GEOMETRIES_UPDATE_NOTES = `<b>IMPROVEMENTS:</b><br>
    - Dedicated Scripts tab with compact file management and local preferences.<br>
    - Persistent imported files, labels, colors and visibility.<br>
    - English, Portuguese, Spanish and Polish; color swatches and optional map framing.<br>
    - Improved validation, layer cleanup, labels and state boundary feedback.<br>
`;
    const defaultLabelName = /^name|name$/i;
    const palette = ["deepskyblue", "magenta", "limegreen", "orange", "teal", "navy", "maroon",
        "red", "yellow", "white", "black", "cyan", "purple", "gold", "dodgerblue", "hotpink", "darkgreen", "saddlebrown"];
    const maxImportedLayers = 7;
    const colorNames: Record<string, string> = {
        deepskyblue: "Sky blue", magenta: "Magenta", limegreen: "Lime green", orange: "Orange",
        teal: "Teal", navy: "Navy", maroon: "Maroon", red: "Red", yellow: "Yellow", white: "White",
        black: "Black", cyan: "Cyan", purple: "Purple", gold: "Gold", dodgerblue: "Bright blue",
        hotpink: "Pink", darkgreen: "Dark green", saddlebrown: "Brown"
    };
    const ptColors: Record<string, string> = { deepskyblue:"Azul-celeste", magenta:"Magenta", limegreen:"Verde-lima", orange:"Laranja", teal:"Verde-petróleo", navy:"Azul-marinho", maroon:"Vinho", red:"Vermelho", yellow:"Amarelo", white:"Branco", black:"Preto", cyan:"Ciano", purple:"Roxo", gold:"Dourado", dodgerblue:"Azul-vivo", hotpink:"Rosa", darkgreen:"Verde-escuro", saddlebrown:"Marrom" };
    const prefKey = "WMEGeometriesUIPrefs";
    let prefs = { language: "auto", tabDisplay: "icon-name", focusOnImport: "on" };
    try {
        const saved = JSON.parse(localStorage.getItem(prefKey) || "{}");
        if (["auto", "en", "pt", "es", "pl"].includes(saved.language)) prefs.language = saved.language;
        if (["icon", "icon-name", "name"].includes(saved.tabDisplay)) prefs.tabDisplay = saved.tabDisplay;
        if (["on", "off"].includes(saved.focusOnImport)) prefs.focusOnImport = saved.focusOnImport;
    } catch (error) { console.warn("[WME Geometries] UI preferences unavailable", error); }
    let systemLocale = "en";
    try { const locale = await sdk.Settings.getLocale(); systemLocale = (typeof locale === "string" ? locale : locale?.localeCode) || globalThis.navigator?.language || "en"; }
    catch { systemLocale = globalThis.navigator?.language || "en"; }
    const esColors: Record<string, string> = {deepskyblue:"Azul celeste",magenta:"Magenta",limegreen:"Verde lima",orange:"Naranja",teal:"Verde azulado",navy:"Azul marino",maroon:"Granate",red:"Rojo",yellow:"Amarillo",white:"Blanco",black:"Negro",cyan:"Cian",purple:"Morado",gold:"Dorado",dodgerblue:"Azul intenso",hotpink:"Rosa",darkgreen:"Verde oscuro",saddlebrown:"Marrón"};
    const es: Record<string, string> = {
        "Empty polygon": "Polígono vacío",
        "Invalid polygon ring": "Anillo de polígono no válido",
        "LineString needs at least two positions": "LineString requiere al menos dos posiciones",
        "Feature has no geometry": "Elemento sin geometría",
        "Invalid longitude/latitude; use geographic coordinates in degrees": "Longitud/latitud no válida; use coordenadas geográficas en grados",
        "Invalid geometry data": "Datos de geometría no válidos",
        "Preferences apply this session only.": "Las preferencias solo se aplican en esta sesión.",
        "Just now": "Ahora mismo", "Unknown color":"Color desconocido", "Color already used by another layer":"Color ya utilizado por otra capa",
        " — not saved locally":" — no guardada localmente", "Layer visible, but local storage failed; re-import after reload.":"La capa está disponible, pero no se pudo guardar; vuelva a importarla al recargar.",
        "Local storage unavailable; imports remain usable this session.":"Almacenamiento local no disponible; puede importar durante esta sesión.",
        "Forget saved file":"Olvidar archivo guardado", "Import geometry":"Importar geometría", "Choose geometry file":"Seleccionar archivo de geometría",
        "Coords: longitude/latitude (degrees; no automatic reprojection).":"Coords.: longitud/latitud (grados; sin reproyección automática).",
        "Contribution preview":"Vista previa de la contribución", "Geometry files":"Archivos de geometría", "Manage layers":"Gestionar capas", "No imported files":"Ningún archivo importado", "Utilities":"Utilidades", "Draw state boundary":"Dibujar límite estatal",
        "Draw State Boundary":"Dibujar límite estatal", "Clear all layers":"Eliminar todas las capas", "Clear All":"Eliminar todas las capas",
        "Preferences":"Preferencias", "Language":"Idioma", "Automatic (WME)":"Automático (WME)", "English":"English", "Português":"Português", "Español":"Español",
        "Tab appearance":"Aspecto de la pestaña", "Icon + name":"Icono + nombre", "Icon only":"Solo icono", "Name only":"Solo nombre", "Focus map on import":"Centrar mapa al importar", "On":"Activado", "Off":"Desactivado",
        "No state geometry available. Please zoom in and try again.":"Límite estatal no disponible. Acerque el mapa e inténtelo de nuevo.", "boundary feature":"elemento de límite", "boundary features":"elementos de límite",
        "No geometry to locate":"No hay geometría para localizar", "Geometry outside the map latitude range":"Geometría fuera del rango de latitud del mapa", "Could not locate layer on the map.":"No se pudo localizar la capa en el mapa.",
        "Seven imported layers maximum; clear a layer first.":"Máximo de siete capas importadas; elimine una primero.", " — incomplete; clear layer to retry cleanup":" — incompleta; elimine la capa para reintentar la limpieza",
        "No features loaded":"No se cargaron elementos", "File content is empty":"Archivo vacío", "Malformed XML":"XML no válido", "Locate layer on map":"Localizar capa en el mapa", "Locate layer":"Localizar capa",
        "Label field":"Campo de etiqueta", "(no labels)":"(sin etiquetas)", "Change labels":"Cambiar etiquetas", "Color":"Color", "Change color":"Cambiar color", "Remove layer":"Eliminar capa", "Clear layer":"Eliminar capa",
        "Show layer":"Mostrar capa", "Hide layer":"Ocultar capa", "Hidden":"Oculta", "Layer visibility":"Visibilidad de la capa", "Load cached layers":"Cargar capas guardadas", "Draw the boundary for the topmost state":"Dibujar el límite del estado principal"
    };
    const plColors: Record<string, string> = {"deepskyblue": "Błękitny", "magenta": "Magenta", "limegreen": "Limonkowy", "orange": "Pomarańczowy", "teal": "Morski", "navy": "Granatowy", "maroon": "Bordowy", "red": "Czerwony", "yellow": "Żółty", "white": "Biały", "black": "Czarny", "cyan": "Cyjan", "purple": "Fioletowy", "gold": "Złoty", "dodgerblue": "Jasnoniebieski", "hotpink": "Różowy", "darkgreen": "Ciemnozielony", "saddlebrown": "Brązowy"};
    const pl: Record<string, string> = {
        "Empty polygon": "Pusty wielokąt",
        "Invalid polygon ring": "Nieprawidłowy pierścień wielokąta",
        "LineString needs at least two positions": "Linia (LineString) wymaga co najmniej dwóch punktów",
        "Feature has no geometry": "Obiekt nie ma geometrii",
        "Invalid longitude/latitude; use geographic coordinates in degrees": "Nieprawidłowa długość lub szerokość geograficzna; użyj współrzędnych w stopniach",
        "Invalid geometry data": "Nieprawidłowe dane geometrii",
        "Preferences apply this session only.": "Ustawienia obowiązują tylko w tej sesji.",
        "Just now": "Przed chwilą",
        "Unknown color": "Nieznany kolor",
        "Color already used by another layer": "Kolor jest już używany przez inną warstwę",
        " — not saved locally": " — niezapisana lokalnie",
        "Layer visible, but local storage failed; re-import after reload.": "Warstwa jest dostępna, ale nie została zapisana lokalnie; zaimportuj ją ponownie po odświeżeniu.",
        "Local storage unavailable; imports remain usable this session.": "Pamięć lokalna jest niedostępna; importowane warstwy będą dostępne w tej sesji.",
        "Forget saved file": "Usuń zapisany plik",
        "Import geometry": "Import geometrii",
        "Choose geometry file": "Wybierz plik geometrii",
        "Coords: longitude/latitude (degrees; no automatic reprojection).": "Współrzędne: długość/szerokość geograficzna (w stopniach; bez automatycznej reprojekcji).",
        "Contribution preview": "Podgląd proponowanych zmian",
        "Geometry files": "Pliki geometrii",
        "Manage layers": "Zarządzanie warstwami",
        "No imported files": "Brak zaimportowanych plików",
        "Utilities": "Narzędzia",
        "Draw state boundary": "Narysuj granicę regionu",
        "Draw State Boundary": "Narysuj granicę regionu",
        "Clear all layers": "Usuń wszystkie warstwy",
        "Clear All": "Usuń wszystkie warstwy",
        "Preferences": "Ustawienia",
        "Language": "Język",
        "Automatic (WME)": "Automatycznie (WME)",
        "English": "English",
        "Português": "Português",
        "Español": "Español",
        "Polski": "Polski",
        "Tab appearance": "Wygląd karty",
        "Icon + name": "Ikona i nazwa",
        "Icon only": "Tylko ikona",
        "Name only": "Tylko nazwa",
        "Focus map on import": "Dopasuj widok mapy po imporcie",
        "On": "Włączone",
        "Off": "Wyłączone",
        "No state geometry available. Please zoom in and try again.": "Geometria regionu jest niedostępna. Przybliż mapę i spróbuj ponownie.",
        "boundary feature": "obiekt granicy",
        "boundary features": "obiekty granicy",
        "No geometry to locate": "Brak geometrii do zlokalizowania",
        "Geometry outside the map latitude range": "Geometria poza zakresem szerokości geograficznej mapy",
        "Could not locate layer on the map.": "Nie udało się zlokalizować warstwy na mapie.",
        "Seven imported layers maximum; clear a layer first.": "Można zaimportować maksymalnie siedem warstw. Najpierw usuń jedną z nich.",
        " — incomplete; clear layer to retry cleanup": " — niekompletna; usuń warstwę, aby ponowić czyszczenie",
        "No features loaded": "Nie wczytano żadnych obiektów",
        "File content is empty": "Plik jest pusty",
        "Malformed XML": "Nieprawidłowy XML",
        "Locate layer on map": "Pokaż warstwę na mapie",
        "Locate layer": "Pokaż warstwę",
        "Label field": "Pole etykiety",
        "(no labels)": "(bez etykiet)",
        "Change labels": "Zmień etykiety",
        "Color": "Kolor",
        "Change color": "Zmień kolor",
        "Remove layer": "Usuń warstwę",
        "Clear layer": "Usuń warstwę",
        "Show layer": "Pokaż warstwę",
        "Hide layer": "Ukryj warstwę",
        "Hidden": "Ukryta",
        "Layer visibility": "Widoczność warstwy",
        "Load cached layers": "Wczytaj zapisane warstwy",
        "Draw the boundary for the topmost state": "Narysuj granicę regionu wskazanego przez WME",
        "Saved file": "Zapisany plik",
        "Some layers could not be cleared; retry Clear All": "Nie udało się usunąć niektórych warstw; ponów usuwanie wszystkich warstw.",
        "Unsupported format": "Nieobsługiwany format",
        "Unsupported geometry": "Nieobsługiwana geometria",
        "IndexedDB unavailable": "IndexedDB jest niedostępna",
        "IndexedDB blocked by another tab": "IndexedDB jest zablokowana przez inną kartę",
        "Storage transaction aborted": "Transakcja zapisu została przerwana",
        "Storage transaction failed": "Transakcja zapisu nie powiodła się",
        "Polygons with multiple intersections at the same vertex are not supported. They must be splittable into distinct polygons. Please contact the maintainers with the original data.": "Wielokąty z wielokrotnymi przecięciami w tym samym wierzchołku nie są obsługiwane. Muszą dać się podzielić na oddzielne wielokąty. Skontaktuj się z opiekunami skryptu, dołączając oryginalne dane."
    };
    const supportedLanguages = new Set(["en", "pt", "es", "pl"]);
    const language = () => {
        if (prefs.language !== "auto") return prefs.language;
        const primary = String(systemLocale).toLowerCase().split(/[-_]/)[0];
        return supportedLanguages.has(primary) ? primary : "en";
    };
    const polishPlural = new Intl.PluralRules("pl");
    const polishNoun = (n: number, one: string, few: string, many: string) => ({one, few, many, other: many, zero: many, two: few})[polishPlural.select(n)];
    const tr = (en: string, pt: string): string => {
        const lang = language();
        if (lang === "pt") return pt;
        if (lang === "pl") {
            if (Object.hasOwn(pl, en)) return pl[en];
            if (en.startsWith("Formats: ")) return en.replace("Formats:", "Formaty:");
            const features = en.match(/^ · (\d+) features?$/);
            if (features) return ` · ${features[1]} ${polishNoun(Number(features[1]), "obiekt", "obiekty", "obiektów")}`;
            const boundary = en.match(/^(\d+) boundary features?$/);
            if (boundary) return `${boundary[1]} ${polishNoun(Number(boundary[1]), "obiekt granicy", "obiekty granicy", "obiektów granicy")}`;
            if (/^\d+ (min|h|d) ago$/.test(en)) return en.replace(/^(\d+) (min|h|d) ago$/, (_, n, u) => `${n} ${u === "h" ? "godz." : u === "d" ? (n === "1" ? "dzień" : "dni") : "min"} temu`);
            if (en.startsWith("Color of ")) return `Kolor warstwy ${en.slice(9)}`;
            return en;
        }
        if (lang !== "es") return en;
        if (Object.hasOwn(es, en)) return es[en];
        if (en.startsWith("Formats: ")) return en.replace("Formats:", "Formatos:");
        if (/^ · \d+ features?$/.test(en)) return en.replace(/features?$/, en.endsWith("features") ? "elementos" : "elemento");
        if (/^\d+ (min|h|d) ago$/.test(en)) return `hace ${en.slice(0,-4)}`;
        if (en.startsWith("Color of ")) return `Color de ${en.slice(9)}`;
        return en;
    };
    const colorName = (color: string) => (({en:colorNames, pt:ptColors, es:esColors, pl:plColors} as Record<string, Record<string, string>>)[language()] || colorNames)[color] || color;
    let filesSection: HTMLDetailsElement, layerCount: HTMLSpanElement, scriptTabLabel: HTMLElement | undefined;
    function savePrefs() {
        try { localStorage.setItem(prefKey, JSON.stringify(prefs)); }
        catch (error) { console.warn("[WME Geometries] UI preferences could not be saved", error); report(tr("Preferences apply this session only.", "Preferências válidas apenas nesta sessão."), true); }
    }
    // UI translations are attached to the nodes, not to geometry data.
    function bilingual<T extends HTMLElement>(el: T, en: string, pt: string, attr: WGTranslationAttr = "textContent"): T {
        const node: WGTranslated = el;
        node._wgTranslations ||= {};
        node._wgTranslations[attr] = [en, pt];
        node[attr] = tr(en, pt);
        return el;
    }
    function translated<K extends keyof HTMLElementTagNameMap>(tag: K, cls: string, en: string, pt: string) { return bilingual(uiElement(tag, cls), en, pt); }
    function refreshLanguage() {
        function visit(el: WGTranslated) {
            for (const [attr, pair] of Object.entries(el._wgTranslations || {})) { if (pair) el[attr as WGTranslationAttr] = tr(...pair); }
            for (const child of el.children) if (child instanceof HTMLElement) visit(child);
        }
        visit(geobox);
        refreshColorSelectors();
        refreshLayerCount();
        refreshRelativeTimes();
        for (const layer of geometryLayers.values()) refreshVisibilityControl(layer);
        for (const layer of geometryLayers.values()) if (layer.focusStatus) report("", false, layer.focusStatus);
        updateTabLabel();
        if (status) report("");
        if (boundaryStatus) report("", false, boundaryStatus);
        if (clearStatus) report("", false, clearStatus);
    }
    const geometryLayers = new Map<string, WGLayer>();
    const formathelp = "GeoJSON, KML, WKT, GPX, GML";
    const supportedFormats = new Set(formathelp.toUpperCase().split(", "));
    let layerindex = 0;
    let geolist: HTMLUListElement, status: HTMLParagraphElement, boundaryStatus: HTMLParagraphElement, clearStatus: HTMLParagraphElement, boundaryList: HTMLDivElement;
    let dbPromise: Promise<IDBDatabase> | undefined;
    let operationTail: Promise<void> = Promise.resolve();
    function report(message: string, error = false, target: HTMLElement | undefined = status) {
        if (!target) return;
        target.textContent = message;
        target.style.color = error ? "var(--wg-danger, #b42318)" : "";
    }
    function enqueue(label: string, operation: () => void | Promise<void>, target?: HTMLElement) {
        const task = operationTail.then(operation);
        operationTail = task.catch(error => {
            console.error(`[WME Geometries] ${label} failed`, error);
            report(`${label}: ${wgErrorMessage(error)}`, true, target);
        });
        return operationTail;
    }
    function relativeTime(createdAt: number, now = Date.now()) {
        const minutes = Math.max(0, Math.floor((now - createdAt) / 60000));
        if (minutes === 0) return tr("Just now", "Agora");
        const [amount, unit] = minutes < 60 ? [minutes, "min"] :
            minutes < 1440 ? [Math.floor(minutes / 60), "h"] : [Math.floor(minutes / 1440), "d"];
        return tr(`${amount} ${unit} ago`, `há ${amount} ${unit}`);
    }
    function refreshRelativeTimes() {
        const now = Date.now();
        for (const layer of geometryLayers.values()) {
            if (layer.ageLabel && layer.data) layer.ageLabel.textContent = relativeTime(layer.data.createdAt, now);
        }
    }
    // Separate database; never clear other scripts' data or the legacy key.
    function openDB() {
        if (!dbPromise) {
            dbPromise = new Promise<IDBDatabase>((resolve, reject) => {
                const req = indexedDB.open("WMEGeometriesLocal", 1);
                req.onupgradeneeded = () => {
                    if (!req.result.objectStoreNames.contains("layers")) {
                        req.result.createObjectStore("layers", { keyPath: "key" });
                    }
                };
                req.onsuccess = () => {
                    const db = req.result;
                    db.onversionchange = () => { db.close(); dbPromise = undefined; };
                    resolve(db);
                };
                req.onerror = () => reject(req.error || new Error(tr("IndexedDB unavailable", "IndexedDB indisponível")));
                req.onblocked = () => reject(new Error(tr("IndexedDB blocked by another tab", "IndexedDB bloqueado por outra aba")));
            }).catch(error => { dbPromise = undefined; throw error; });
        }
        return dbPromise;
    }
    async function storageRequest<T>(mode: IDBTransactionMode, action: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
        const db = await openDB();
        return new Promise<T>((resolve, reject) => {
            const tx = db.transaction("layers", mode);
            let req: IDBRequest<T>;
            tx.oncomplete = () => resolve(req.result);
            tx.onabort = () => reject(tx.error || new Error(tr("Storage transaction aborted", "Transação de armazenamento abortada")));
            tx.onerror = () => reject(tx.error || new Error(tr("Storage transaction failed", "Falha na transação de armazenamento")));
            try { req = action(tx.objectStore("layers")); }
            catch (error) { reject(error); tx.abort(); }
        });
    }
    const saveRecord = (data: WGRecord) => storageRequest("readwrite", store => store.put(data));
    const deleteRecord = (key: string) => storageRequest("readwrite", store => store.delete(key));
    const allRecords = (): Promise<WGRecord[]> => storageRequest("readonly", store => store.getAll());
    function nextColor(preferred?: string) {
        const used = new Set([...geometryLayers.values()].map(x => x.data?.color));
        return preferred !== undefined && palette.includes(preferred) && !used.has(preferred)
            ? preferred : palette.find(c => !used.has(c));
    }
    // Keep existing colors distinct and make released colors available again.
    function colorInUse(color: string, exceptLayer: WGLayer) {
        return [...geometryLayers.values()].some(layer => layer !== exceptLayer && layer.data?.color === color);
    }
    function refreshLayerCount() {
        if (layerCount) layerCount.textContent = String([...geometryLayers.values()].filter(l => l.data && l.li).length);
    }
    function revealImportedLayer(layer: WGLayer) {
        for (const other of geometryLayers.values()) if (other.details) other.details.open = other === layer;
        filesSection.open = true;
    }
    function refreshColorSelectors() {
        for (const layer of geometryLayers.values()) {
            if (!layer.colorSelect || !layer.data || !layer.colorOptions || !layer.colorCurrentName || !layer.colorCurrentSwatch || !layer.colorSwatch || !layer.layerTitle || !layer.li) continue;
            for (const option of layer.colorOptions) {
                option.disabled = colorInUse(option.value, layer);
                option.setAttribute("aria-pressed", String(option.value === layer.data.color));
                option._wgColorName.textContent = colorName(option.value);
            }
            layer.colorCurrentName.textContent = colorName(layer.data.color);
            layer.colorCurrentSwatch.style.backgroundColor = layer.data.color;
            layer.colorSwatch.style.backgroundColor = layer.data.color;
            layer.colorSwatch.title = colorName(layer.data.color);
            layer.layerTitle.style.color = "";
            layer.li.style.color = "";

        }
    }
    async function changeLayerColor(layer: WGImportedLayer, color: string) {
        if (!layer.mapAdded || !geometryLayers.has(layer.id)) return;
        try {
            if (!palette.includes(color)) throw new Error(tr("Unknown color", "Cor desconhecida"));
            if (colorInUse(color, layer)) throw new Error(tr("Color already used by another layer", "Cor já usada por outra camada"));
            const previous = layer.data.color;
            if (previous === color) return;
            try { await renderFeatures(layer, layer.data.label, color); }
            catch (error) {
                try { await renderFeatures(layer, layer.data.label, previous); }
                catch (rollback) { console.error("Color rollback failed", rollback); }
                throw error;
            }
            layer.data.color = color;
            report("");
            await persist(layer);
        } finally {
            refreshColorSelectors();
        }
    }
    function newKey() {
        return globalThis.crypto?.randomUUID?.() || `${Date.now()}-${Math.random().toString(36).slice(2)}`;
    }
    async function persist(layer: WGLayer) {
        if (!layer.data) return;
        try {
            await saveRecord(layer.data);
            layer.persisted = true;
            if (layer.persistenceNote) { delete layer.persistenceNote._wgTranslations; layer.persistenceNote.textContent = ""; }
        } catch (error) {
            if (layer.persistenceNote) bilingual(layer.persistenceNote, " — not saved locally", " — não salva localmente");
            console.warn("[WME Geometries] Local save failed", error);
            report(tr("Layer visible, but local storage failed; re-import after reload.", "Camada visível, mas não salva; reimporte após recarregar."), true);
        }
    }
    function refreshVisibilityControl(layer: WGLayer) {
        const visible = layer.data ? layer.data.visible !== false : layer.visible !== false;
        if (layer.visibilityButton) {
            layer.visibilityButton.textContent = visible ? tr("Hide layer", "Ocultar camada") : tr("Show layer", "Exibir camada");
            layer.visibilityButton.setAttribute("aria-pressed", String(!visible));
            layer.visibilityButton.disabled = !layer.mapAdded;
        }
        if (layer.hiddenNote) layer.hiddenNote.textContent = visible ? "" : ` · ${tr("Hidden", "Oculta")}`;
    }
    async function setVisibility(layer: WGLayer, visible: boolean, fromNative = false) {
        if (!layer?.mapAdded || !geometryLayers.has(layer.id)) return;
        const previous = layer.data ? layer.data.visible !== false : layer.visible !== false;
        // Events caused by our own checkbox updates must not write again.
        if (fromNative && previous === visible) return;
        try {
            await sdk.Map.setLayerVisibility({ layerName: layer.id, visibility: visible });
            if (!fromNative && layer.checkboxAdded) {
                await sdk.LayerSwitcher.setLayerCheckboxChecked({name: layer.id, isChecked: visible});
            }
        } catch (error) {
            try { await sdk.Map.setLayerVisibility({layerName: layer.id, visibility: previous}); }
            catch (rollback) { console.error("Visibility rollback failed", rollback); }
            if (layer.checkboxAdded) {
                try { await sdk.LayerSwitcher.setLayerCheckboxChecked({name: layer.id, isChecked: previous}); }
                catch (rollback) { console.error("Checkbox rollback failed", rollback); }
            }
            throw error;
        }
        if (layer.data) {
            layer.data.visible = visible;
            refreshVisibilityControl(layer);
            if (previous !== visible) await persist(layer);
        } else { layer.visible = visible; refreshVisibilityControl(layer); }
    }
    sdk.Events.on({
        eventName: "wme-layer-checkbox-toggled",
        eventHandler({ name, checked }: { name: string; checked: boolean }) {
            if (!geometryLayers.has(name) || typeof checked !== "boolean") return;
            void enqueue(tr("Layer visibility", "Visibilidade da camada"), async () => {
                const layer = geometryLayers.get(name);
                if (!layer?.mapAdded || !layer.checkboxAdded) return;
                // Re-read actual checkbox state: an older event may arrive after a newer click.
                const current = await sdk.LayerSwitcher.isLayerCheckboxChecked({name});
                if (typeof current === "boolean") await setVisibility(layer, current, true);
            });
        },
    });
    async function loadLayers() {
        let files;
        try { files = await allRecords(); }
        catch (error) { report(tr("Local storage unavailable; imports remain usable this session.", "Armazenamento local indisponível; importações funcionam nesta sessão."), true); console.warn(error); return; }
        files.sort((a,b) => (a.createdAt || 0) - (b.createdAt || 0));
        for (const data of files) {
            try { await processGeometryFile(data, true); }
            catch (error) {
                console.error("[WME Geometries] Cached file could not be restored", error);
                // Keep the saved record until the user explicitly clears it.
                const li = document.createElement("li");
                li.className = "wg-restore-error";
                li.textContent = `${data?.fileName || tr("Saved file", "Arquivo salvo")}: ${wgErrorMessage(error)} `;
                const button = document.createElement("button");
                button.type = "button";
                bilingual(button, "Forget saved file", "Esquecer arquivo salvo");
                button.className = "wg-button wg-danger";
                button.addEventListener("click", () => void enqueue(tr("Forget saved file", "Esquecer arquivo salvo"), async () => {
                    await deleteRecord(data.key); li.remove();
                }));
                li.appendChild(button); geolist.appendChild(li);
            }
        }
    }
    const geobox = document.createElement("div");
    geobox.id = "wme-geometries-panel";
    Object.assign(geobox.style, {
        padding: "12px",
        margin: "8px",
        boxSizing: "border-box",
        minWidth: "0",
        maxWidth: "calc(100% - 16px)",
        flexShrink: "0",
        overflowWrap: "anywhere"
    });
    // The SDK owns the Scripts tab; never insert controls in Your Map / Areas.
    let scriptTabPane: HTMLElement | null = null;
    function addGeometriesControls() {
        if (scriptTabPane?.isConnected && geobox.parentElement !== scriptTabPane) {
            scriptTabPane.appendChild(geobox);
            console.info("[WME Geometries] Interface inserida: Scripts > Geometries");
        }
    }
    function refreshSidebar() { addGeometriesControls(); }
    function updateTabLabel() {
        if (!scriptTabLabel) return;
        const label = scriptTabLabel;
        label.replaceChildren();
        if (prefs.tabDisplay !== "name") {
            const mark = uiElement("span", "", "◇");
            Object.assign(mark.style, { color: "#176ac7", fontSize: "19px", fontWeight: "bold", lineHeight: "1", verticalAlign: "middle" });
            mark.setAttribute("aria-hidden", "true");
            label.appendChild(mark);
        }
        if (prefs.tabDisplay !== "icon") label.appendChild(uiElement("span", "", prefs.tabDisplay === "name" ? "Geometries" : " Geometries"));
        label.title = "WME Geometries";
        label.setAttribute("aria-label", "WME Geometries");
    }
    async function registerGeometriesTab() {
        try {
            const { tabLabel, tabPane } = await sdk.Sidebar.registerScriptTab();
            scriptTabLabel = tabLabel;
            updateTabLabel();
            scriptTabPane = tabPane;
            refreshSidebar();
            console.info("[WME Geometries] Aba Scripts registrada");
        } catch (error) {
            console.warn("[WME Geometries] Aba Scripts indisponivel.", error);
        }
    }
    // Look up only the shared UI, even if it is temporarily detached.
    function findGeoElement<T extends HTMLElement>(id: string): T | null {
        return geobox.querySelector<T>("#" + CSS.escape(id));
    }
    // All visual rules are scoped to this script. No changes to WME's theme.
    const UI_CSS = `
#wme-geometries-panel {
    --wg-bg: #fff; --wg-soft: #f5f7fa; --wg-ink: #233345; --wg-muted: #526273;
    --wg-border: #dbe2ea; --wg-blue: #176ac7; --wg-tint: #eaf3ff;
    --wg-danger: #a52d32; --wg-danger-bg: #fff5f5;
    color: var(--wg-ink); font-family: inherit; font-size: 13px; line-height: 1.45;
    color-scheme: light;
}
@media (prefers-color-scheme: dark) {
    #wme-geometries-panel {
        --wg-bg: #202832; --wg-soft: #293440; --wg-ink: #edf2f7; --wg-muted: #bdc9d6;
        --wg-border: #485563; --wg-blue: #90c4ff; --wg-tint: #263e59;
        --wg-danger: #ffb4b8; --wg-danger-bg: #40282d; color-scheme: dark;
    }
}
#wme-geometries-panel *, #wme-geometries-panel *::before, #wme-geometries-panel *::after {box-sizing: border-box;}
#wme-geometries-panel .wg-header {display:flex; align-items:center; gap:10px; padding:12px; margin:0 0 12px; background:var(--wg-tint); border:1px solid var(--wg-border); border-radius:12px; min-width:0;}
#wme-geometries-panel .wg-mark {display:grid; place-items:center; flex:0 0 34px; width:34px; height:34px; border-radius:9px; color:#fff; background:#176ac7; font-size:23px; line-height:1;}
#wme-geometries-panel .wg-heading {min-width:0; flex:1;}
#wme-geometries-panel .wg-title {font-size:15px; font-weight:750; line-height:1.25; margin:0; color:var(--wg-ink);}
#wme-geometries-panel .wg-muted {font-size:11px; color:var(--wg-muted); line-height:1.45; margin:3px 0 0; overflow-wrap:anywhere;}
#wme-geometries-panel .wg-section, #wme-geometries-panel .wg-layer {background:var(--wg-bg); border:1px solid var(--wg-border); border-radius:11px; margin:0 0 9px; min-width:0; max-width:100%;}
#wme-geometries-panel summary {list-style:none; cursor:pointer; user-select:none;}
#wme-geometries-panel summary::-webkit-details-marker {display:none;}
#wme-geometries-panel summary::marker {content:"";}
#wme-geometries-panel .wg-summary, #wme-geometries-panel .wg-layer-summary {display:flex; gap:8px; align-items:center; padding:11px; min-width:0; color:var(--wg-ink);}
#wme-geometries-panel .wg-summary::after, #wme-geometries-panel .wg-layer-summary::after {content:""; display:block; width:7px; height:7px; border-right:1.5px solid var(--wg-muted); border-bottom:1.5px solid var(--wg-muted); transform:rotate(45deg); flex:0 0 7px; margin:0 3px 3px auto;}
#wme-geometries-panel details[open] > summary::after {transform:rotate(225deg); margin-bottom:-3px;}
#wme-geometries-panel .wg-step {display:grid; place-items:center; flex:0 0 23px; height:23px; border-radius:6px; background:var(--wg-tint); color:var(--wg-blue); font-size:15px; line-height:1; font-weight:400;}
#wme-geometries-panel .wg-section-title {font-size:13px; font-weight:700; flex:1; min-width:0;}
#wme-geometries-panel .wg-body {padding:0 11px 12px; min-width:0;}
#wme-geometries-panel .wg-file {display:block; width:100%; max-width:100%; min-width:0; margin:10px 0 8px; font-size:12px; color:var(--wg-ink); border:1px dashed var(--wg-border); border-radius:8px; background:var(--wg-soft); padding:8px; cursor:pointer;}
#wme-geometries-panel .wg-file::file-selector-button {border:0; border-radius:6px; background:#176ac7; color:#fff; padding:7px 9px; margin-right:6px; font:inherit; font-weight:650; cursor:pointer;}
#wme-geometries-panel .wg-layers {padding:0; margin:0; list-style:none; min-width:0;}
#wme-geometries-panel .wg-layers > li {list-style:none; padding:0; margin:0; min-width:0;}
#wme-geometries-panel .wg-layer {margin:0 0 7px;}
#wme-geometries-panel .wg-layer-summary {padding:10px 9px; align-items:flex-start;}
#wme-geometries-panel .wg-layer-summary::after {margin-top:5px;}
#wme-geometries-panel .wg-layer-name {font-size:12px; font-weight:700; color:var(--wg-ink); overflow-wrap:anywhere; line-height:1.35; display:block;}
#wme-geometries-panel .wg-layer-meta {font-size:11px; color:var(--wg-muted); display:block; margin-top:3px; line-height:1.5;}
#wme-geometries-panel .wg-format-link {display:inline; padding:0; margin:0; border:0; background:none; color:var(--wg-blue); font:inherit; font-weight:650; text-decoration:underline; text-underline-offset:2px; cursor:pointer;}
#wme-geometries-panel .wg-format-link:focus-visible {outline:2px solid var(--wg-blue); outline-offset:2px;}
#wme-geometries-panel .wg-age {white-space:nowrap;}
#wme-geometries-panel .wg-focus-status {font-size:11px; margin-top:3px; overflow-wrap:anywhere;}
#wme-geometries-panel .wg-focus-status:empty {display:none;}
#wme-geometries-panel .wg-swatch {flex:0 0 12px; width:12px; height:12px; border:1px solid #8391a1; border-radius:4px; margin-top:3px;}
#wme-geometries-panel .wg-persistence {font-size:11px; color:var(--wg-danger); display:block; overflow-wrap:anywhere;}
#wme-geometries-panel .wg-persistence:empty {display:none;}
#wme-geometries-panel .wg-layer-body {border-top:1px solid var(--wg-border); padding:10px; min-width:0;}
#wme-geometries-panel .wg-field-title {display:block; margin:0 0 6px; font-size:11px; font-weight:700; color:var(--wg-muted);}
#wme-geometries-panel .wg-radio-list {list-style:none; padding:5px; margin:0 0 12px; max-height:164px; overflow:auto; background:var(--wg-soft); border:1px solid var(--wg-border); border-radius:7px;}
#wme-geometries-panel .wg-radio-row {display:flex; align-items:center; gap:6px; padding:4px 3px; margin:0; min-width:0; list-style:none;}
#wme-geometries-panel .wg-radio-row input {accent-color:#176ac7; flex:0 0 auto; margin:0;}
#wme-geometries-panel .wg-radio-row label {font-size:12px; font-weight:400; color:var(--wg-ink); margin:0; overflow-wrap:anywhere; cursor:pointer; min-width:0;}
#wme-geometries-panel .wg-color-row {display:flex; align-items:center; gap:8px; margin:0 0 10px; min-width:0;}
#wme-geometries-panel .wg-color-row label {font-size:12px; font-weight:650; color:var(--wg-muted); margin:0;}
#wme-geometries-panel .wg-select {flex:1; min-width:0; max-width:100%; color:var(--wg-ink); background:var(--wg-bg); border:1px solid var(--wg-border); border-radius:7px; padding:6px; font:inherit; height:auto;}
#wme-geometries-panel .wg-button {display:block; width:100%; max-width:100%; white-space:normal; overflow-wrap:anywhere; border:1px solid var(--wg-border); background:var(--wg-soft); color:var(--wg-ink); border-radius:8px; padding:8px 10px; font:inherit; font-weight:650; font-size:12px; text-align:center; cursor:pointer; height:auto; margin:0;}
#wme-geometries-panel .wg-button:hover {filter:brightness(.96);}
#wme-geometries-panel .wg-layer-actions {display:grid;grid-template-columns:1fr 1fr;gap:6px;margin-top:8px;}
#wme-geometries-panel .wg-hidden-note {color:var(--wg-danger);font-weight:650;}
#wme-geometries-panel .wg-boundary-list:empty {display:none;}
#wme-geometries-panel .wg-boundary-row {margin:5px 0; padding:6px; border:1px solid var(--wg-border);border-radius:7px;}
#wme-geometries-panel .wg-danger {color:var(--wg-danger); background:var(--wg-danger-bg);}
#wme-geometries-panel .wg-primary {color:var(--wg-blue); background:var(--wg-tint);}
#wme-geometries-panel .wg-utility-buttons {display:grid; gap:7px; margin:9px 0;}
#wme-geometries-panel .wg-empty {padding:12px 7px; text-align:center; border:1px dashed var(--wg-border); border-radius:8px; color:var(--wg-muted); font-size:12px; background:var(--wg-soft);}
#wme-geometries-panel .wg-layers:not(:empty) + .wg-empty {display:none;}
#wme-geometries-panel .wg-status {font-size:12px; padding:8px 10px; margin:0 0 9px; border:1px solid var(--wg-border); border-radius:8px; background:var(--wg-soft); overflow-wrap:anywhere;}
#wme-geometries-panel .wg-status:empty {display:none;}
#wme-geometries-panel .wg-restore-error {background:var(--wg-danger-bg); color:var(--wg-danger); border-radius:8px; padding:8px!important; overflow-wrap:anywhere;}
#wme-geometries-panel .wg-count {font-size:11px; font-weight:650; color:var(--wg-muted); background:var(--wg-soft); padding:2px 7px; border-radius:9px;}
#wme-geometries-panel .wg-utility-buttons .wg-status {margin:0;}
#wme-geometries-panel .wg-pref-row {margin:8px 0 12px;}
#wme-geometries-panel .wg-pref-row select {width:100%;}
#wme-geometries-panel .wg-color-row {align-items:flex-start;}
#wme-geometries-panel .wg-color-row > .wg-field-title {margin-top:7px;}
#wme-geometries-panel .wg-color-picker {flex:1; min-width:0; border:1px solid var(--wg-border); border-radius:7px; background:var(--wg-bg);}
#wme-geometries-panel .wg-color-summary {display:flex; align-items:center; gap:7px; padding:7px; min-width:0;}
#wme-geometries-panel .wg-color-summary::after {content:"▾"; margin-left:auto; color:var(--wg-muted);}
#wme-geometries-panel .wg-color-chip {display:inline-block; flex:0 0 15px; width:15px; height:15px; border-radius:4px; border:1px solid #8391a1;}
#wme-geometries-panel .wg-color-text {min-width:0; overflow-wrap:anywhere; font-size:12px;}
#wme-geometries-panel .wg-color-menu {max-height:210px; overflow:auto; border-top:1px solid var(--wg-border); padding:3px;}
#wme-geometries-panel .wg-color-option {display:flex; align-items:center; gap:7px; text-align:left; padding:6px; width:100%; border:0; border-radius:5px; background:transparent; color:var(--wg-ink); font:inherit; cursor:pointer;}
#wme-geometries-panel .wg-color-option[aria-pressed="true"] {background:var(--wg-tint); font-weight:650;}
#wme-geometries-panel .wg-color-option:hover:not(:disabled) {background:var(--wg-soft);}
#wme-geometries-panel .wg-color-option:disabled {opacity:.4; cursor:not-allowed;}
#wme-geometries-panel :is(summary,button,input,select):focus-visible {outline:2px solid #176ac7; outline-offset:2px;}
`;
    function uiElement<K extends keyof HTMLElementTagNameMap>(tag: K, className: string, text?: string): HTMLElementTagNameMap[K] {
        const el = document.createElement(tag);
        if (className) el.className = className;
        if (text !== undefined) el.textContent = text;
        return el;
    }
    function section(icon: string, title: string, titlePt: string, open: boolean) {
        const details = uiElement("details", "wg-section");
        details.open = open;
        const summary = uiElement("summary", "wg-summary");
        const mark = uiElement("span", "wg-step", icon);
        mark.setAttribute("aria-hidden", "true");
        summary.append(mark, translated("span", "wg-section-title", title, titlePt));
        const body = uiElement("div", "wg-body");
        details.append(summary, body);
        geobox.appendChild(details);
        return body;
    }
    function preferencesControl(parent: HTMLElement, en: string, pt: string, values: [string, string, string][], key: keyof typeof prefs) {
        const row = uiElement("div", "wg-pref-row");
        const label = translated("label", "wg-field-title", en, pt);
        const select = uiElement("select", "wg-select");
        select.id = `wg-pref-${key}`; label.htmlFor = select.id;
        for (const [value, text, textPt] of values) {
            const option = translated("option", "", text, textPt);
            option.value = value; select.appendChild(option);
        }
        select.value = prefs[key];
        select.addEventListener("change", () => {
            prefs[key] = select.value;
            if (key === "language") refreshLanguage();
            else if (key === "tabDisplay") updateTabLabel();
            savePrefs();
        });
        row.append(label, select); parent.appendChild(row);
    }
    async function init() {
        geobox.style.padding = "4px 0 8px";
        console.group();
        sdk.Events.on({
            eventName: "wme-sidebar-tab-opened",
            eventHandler: () => refreshSidebar(),
        });
        geobox.appendChild(uiElement("style", "", UI_CSS));
        const header = uiElement("div", "wg-header");
        const mark = uiElement("span", "wg-mark", "◇");
        mark.setAttribute("aria-hidden", "true");
        const heading = uiElement("div", "wg-heading");
        const versionLine = uiElement("p", "wg-muted");
        versionLine.textContent = GM_info.script.version;
        heading.append(uiElement("h4", "wg-title", "WME Geometries"), versionLine);
        header.append(mark, heading);
        geobox.appendChild(header);
        const geoform = section("📁", "Geometry files", "Arquivos de geometria", true);
        filesSection = geoform.parentElement as HTMLDetailsElement;
        layerCount = uiElement("span", "wg-count", "0");
        filesSection.children[0].appendChild(layerCount);
        const inputfile = uiElement("input", "wg-file");
        inputfile.type = "file";
        inputfile.id = "GeometryFile";
        inputfile.title = ".geojson, .gml, .wkt, .kml or .gpx";
        inputfile.accept = ".geojson,.gml,.wkt,.kml,.gpx";
        bilingual(inputfile, "Choose geometry file", "Selecionar arquivo de geometria", "ariaLabel");
        inputfile.addEventListener("change", addGeometryLayer, false);
        geoform.appendChild(inputfile);
        geoform.append(
            translated("p", "wg-muted", `Formats: ${formathelp}`, `Formatos: ${formathelp}`),
            translated("p", "wg-muted", "Coords: longitude/latitude (degrees; no automatic reprojection).", "Coords: longitude/latitude (graus; sem reprojeção automática).")
        );
        status = uiElement("p", "wg-status");
        status.setAttribute("role", "status");
        geoform.appendChild(status);
        geolist = uiElement("ul", "wg-layers");
        geolist.style.marginTop = "9px";
        geoform.append(geolist, translated("div", "wg-empty", "No imported files", "Nenhum arquivo importado"));
        const utilities = section("🛠️", "Utilities", "Utilidades", false);
        const buttons = uiElement("div", "wg-utility-buttons");
        const inputstate = translated("button", "wg-button wg-primary", "Draw state boundary", "Desenhar limite estadual");
        inputstate.type = "button";
        inputstate.value = "Draw State Boundary";
        bilingual(inputstate, "Draw the boundary for the topmost state", "Desenhar o limite do estado principal", "title");
        boundaryStatus = uiElement("p", "wg-status");
        boundaryStatus.id = "wg-boundary-status";
        boundaryStatus.setAttribute("role", "status");
        inputstate.onclick = () => { void enqueue(tr("Draw State Boundary", "Desenhar limite estadual"), async () => {
            report("", false, boundaryStatus);
            await drawStateBoundary();
        }, boundaryStatus); };
        const inputclear = translated("button", "wg-button wg-danger", "Clear all layers", "Limpar todas as camadas");
        inputclear.type = "button";
        inputclear.value = "Clear All";
        clearStatus = uiElement("p", "wg-status");
        clearStatus.id = "wg-clear-status";
        clearStatus.setAttribute("role", "status");
        inputclear.onclick = () => { void enqueue(tr("Clear All", "Limpar todas as camadas"), async () => {
            report("", false, clearStatus);
            await removeGeometryLayers();
        }, clearStatus); };
        boundaryList = uiElement("div", "wg-boundary-list");
        buttons.append(inputstate, boundaryStatus, boundaryList, inputclear, clearStatus);
        utilities.appendChild(buttons);
        const settings = section("⚙️", "Preferences", "Preferências", false);
        preferencesControl(settings, "Language", "Idioma", [["auto","Automatic (WME)","Automático (WME)"],["en","English","English"],["pt","Português","Português"],["es","Español","Español"],["pl","Polski","Polski"]], "language");
        preferencesControl(settings, "Tab appearance", "Exibição da aba", [["icon-name","Icon + name","Ícone + nome"],["icon","Icon only","Somente ícone"],["name","Name only","Somente nome"]], "tabDisplay");
        preferencesControl(settings, "Focus map on import", "Enquadrar mapa ao importar", [["on","On","Ativado"],["off","Off","Desativado"]], "focusOnImport");
        refreshSidebar();
        window.setInterval(refreshRelativeTimes, 15000);
        await registerGeometriesTab();
        await enqueue(tr("Load cached layers", "Carregar camadas salvas"), loadLayers);
        refreshLayerCount();
        try { WazeWrap.Interface.ShowScriptUpdate(GM_info.script.name, GM_info.script.version, GEOMETRIES_UPDATE_NOTES, GF_LINK, FORUM_LINK); }
        catch (error) { console.warn("[WME Geometries] Update notice unavailable", error); }
        console.log("WME Geometries is now available....");
        console.groupEnd();
    }
    function sdkStyleText(context: Parameters<WGSDKStyleContext[string]>[0], key: string): string | undefined {
        const value = context.feature?.properties?.[key];
        return typeof value === "string" ? value : undefined;
    }
    const layerConfig: { defaultRule: { styleContext: WGSDKStyleContext; styleRules: import("wme-sdk-typings").SdkFeatureStyleRule[] } } = {
        defaultRule: {
            styleContext: {
                strokeColor: (context) => sdkStyleText(context, "strokeColor"),
                fillColor: (context) => sdkStyleText(context, "fillColor"),
                labelOutlineColor: (context) => sdkStyleText(context, "labelOutlineColor"),
                label: (context) => sdkStyleText(context, "label"),
            },
            styleRules: [{
                predicate: () => true,
                style: {
                    strokeColor: "${strokeColor}",
                    strokeOpacity: 0.75,
                    strokeWidth: 3,
                    fillColor: "${fillColor}",
                    fillOpacity: 0.1,
                    pointRadius: 6,
                    fontColor: "white",
                    labelOutlineColor: "${labelOutlineColor}",
                    labelOutlineWidth: 4,
                    labelAlign: "center",
                    label: "${label}",
                },
            }],
        },
    };
    async function createLayer(layer: WGLayer) {
        geometryLayers.set(layer.id, layer);
        await sdk.Map.addLayer({ layerName: layer.id,
            styleRules: layer.data ? layerConfig.defaultRule.styleRules : layerConfig.defaultRule.styleRules?.map(rule => ({ ...rule, style: { ...rule.style, fillOpacity: 0 } })),
            styleContext: layerConfig.defaultRule.styleContext });
        layer.mapAdded = true;
        await sdk.Map.setLayerVisibility({ layerName: layer.id, visibility: layer.data?.visible !== false });
        await sdk.LayerSwitcher.addLayerCheckbox({ name: layer.id, isChecked: layer.data?.visible !== false });
        layer.checkboxAdded = true;
    }
    async function removeRuntime(layer: WGLayer) {
        // Track each completed step so cleanup can be retried after SDK failures.
        if (layer.mapAdded) {
            await sdk.Map.removeLayer({ layerName: layer.id });
            layer.mapAdded = false;
        }
        if (layer.checkboxAdded) {
            await sdk.LayerSwitcher.removeLayerCheckbox({ name: layer.id });
            layer.checkboxAdded = false;
        }
        geometryLayers.delete(layer.id);
        refreshColorSelectors();
    }
    async function clearLayer(layer: WGLayer) {
        await removeRuntime(layer);
        try {
            if (layer.data && layer.persisted) await deleteRecord(layer.data.key);
        } catch (error) {
            // Keep a retryable UI entry if the record could return after reload.
            geometryLayers.set(layer.id, layer);
            refreshColorSelectors();
            throw error;
        }
        layer.li?.remove();
        refreshLayerCount();
    }
    async function drawStateBoundary() {
        const topState = await sdk.DataModel.States.getTopState();
        if (!topState?.geometry?.coordinates) throw new Error(tr("No state geometry available. Please zoom in and try again.", "Limite estadual indisponível. Aproxime o mapa e tente novamente."));
        const layerName = `(${topState.name})`;
        const features = normalizeFeatures({ type: "Feature", properties: {}, geometry: topState.geometry });
        const old = geometryLayers.get(layerName);
        if (old) await clearLayer(old);
        const layer: WGLayer = { id: layerName, features, visible: true, mapAdded: false, checkboxAdded: false };
        try {
            await createLayer(layer);
            await renderFeatures(layer, null);
            const row = uiElement("div", "wg-boundary-row");
            layer.li = row;
            row.appendChild(uiElement("div", "wg-layer-name", topState.name));
            layer.hiddenNote = uiElement("span", "wg-hidden-note");
            row.appendChild(layer.hiddenNote);
            const actions = uiElement("div", "wg-layer-actions");
            const visibility = uiElement("button", "wg-button wg-primary");
            visibility.type = "button";
            layer.visibilityButton = visibility;
            visibility.addEventListener("click", () => void enqueue(tr("Layer visibility", "Visibilidade da camada"), () => setVisibility(layer, layer.visible === false), boundaryStatus));
            const remove = translated("button", "wg-button wg-danger", "Remove layer", "Remover camada");
            remove.type = "button";
            remove.addEventListener("click", () => void enqueue(tr("Clear layer", "Remover camada"), async () => { await clearLayer(layer); report("", false, boundaryStatus); }, boundaryStatus));
            actions.append(visibility, remove); row.appendChild(actions); boundaryList.appendChild(row);
            refreshVisibilityControl(layer);
            report(`${topState.name}: ${language() === "pl" ? tr(`${features.length} boundary ${features.length === 1 ? "feature" : "features"}`, "") : `${features.length} ${features.length === 1 ? tr("boundary feature", "feição de limite") : tr("boundary features", "feições de limite")}`}`, false, boundaryStatus);
        } catch (error) {
            try { await removeRuntime(layer); layer.li?.remove(); } catch (cleanup) { console.error("Boundary cleanup failed", cleanup); }
            throw error;
        }
    }
    // Fit all normalized features. A small minimum extent avoids maximum zoom on a single point.
    function layerExtent(features: WGFeature[]): [number, number, number, number] {
        let west = Infinity, south = Infinity, east = -Infinity, north = -Infinity;
        function visit(coords: WGPosition | WGPosition[] | WGPosition[][]) {
            if (typeof coords[0] === "number") {
                const p = coords as WGPosition;
                west = Math.min(west, p[0]); east = Math.max(east, p[0]);
                south = Math.min(south, p[1]); north = Math.max(north, p[1]);
            } else for (const item of coords) if (Array.isArray(item)) visit(item);
        }
        for (const feature of features) visit(feature.geometry.coordinates);
        if (![west, south, east, north].every(Number.isFinite)) throw new Error(tr("No geometry to locate", "Nenhuma geometria para localizar"));
        const latLimit = 85.05112878;
        if (south >= latLimit || north <= -latLimit) throw new Error(tr("Geometry outside the map latitude range", "Geometria fora da faixa de latitude do mapa"));
        const xPad = Math.max((east - west) * 0.10, 0.001);
        const yPad = Math.max((north - south) * 0.10, 0.001);
        return [Math.max(-180, west - xPad), Math.max(-latLimit, south - yPad),
            Math.min(180, east + xPad), Math.min(latLimit, north + yPad)];
    }
    async function focusLayer(layer: WGLayer) {
        if (!layer.mapAdded || !geometryLayers.has(layer.id)) return;
        // Navigation errors must never undo an otherwise successful import.
        report("", false, layer.focusStatus);
        try {
            await sdk.Map.zoomToExtent({ bbox: layerExtent(layer.features) });
        } catch (error) {
            console.warn("[WME Geometries] Map focus failed", error);
            report(tr("Could not locate layer on the map.", "Não foi possível localizar a camada no mapa."), true, layer.focusStatus);
        }
    }
    function addGeometryLayer() {
        const fileListElement = findGeoElement<HTMLInputElement>("GeometryFile");
        if (!fileListElement) return;
        const file = fileListElement.files?.[0];
        fileListElement.value = "";
        if (file) void enqueue(tr("Import geometry", "Importar geometria"), () => processGeometryFile(file, false));
    }
    async function processGeometryFile(file: File | WGRecord, restoring: boolean) {
        const cached = restoring && "fileContent" in file ? file : undefined;
        const selected = !restoring && file instanceof File ? file : undefined;
        if (!cached && !selected) throw new Error(tr("Invalid geometry data", "Dados de geometria inválidos"));
        const fileName = cached ? cached.fileName : selected!.name.replace(/\.[^.]+$/, "");
        const fileExt = (cached ? cached.fileExt : selected!.name.split(".").pop() || "").toUpperCase();
        if (!supportedFormats.has(fileExt)) throw new Error(`${tr("Unsupported format", "Formato não suportado")}: ${fileExt}`);
        if ([...geometryLayers.values()].filter(layer => layer.data).length >= maxImportedLayers) {
            throw new Error(tr("Seven imported layers maximum; clear a layer first.", "Limite de sete camadas importadas; remova uma primeiro."));
        }
        const color = nextColor(cached?.color);
        if (!color) throw new Error(tr("Seven imported layers maximum; clear a layer first.", "Limite de sete camadas importadas; remova uma primeiro."));
        const fileContent = cached ? cached.fileContent : await selected!.text();
        const data: WGRecord = { key: cached?.key ?? newKey(), fileName, fileExt, fileContent,
            color, createdAt: cached?.createdAt ?? Date.now(), visible: cached?.visible !== false,
            label: cached?.label ?? null };
        const features = parseFile(data);
        const keys = [...new Set(features.flatMap(f => Object.keys(f.properties || {})))].filter(k => k !== "style");
        data.label = cached && (cached.label === null || (typeof cached.label === "string" && keys.includes(cached.label))) ? cached.label : (keys.find(k => k.toLowerCase() === "name") || keys.find(k => defaultLabelName.test(k)) || null);
        const layer: WGImportedLayer = { id: `wme_geometry_${++layerindex}`, data, features, keys,
            mapAdded: false, checkboxAdded: false, persisted: restoring };
        try {
            await createLayer(layer);
            await renderFeatures(layer, data.label);
            addLayerControls(layer);
            if (!restoring) {
                revealImportedLayer(layer);
                report("");
            }
            if (!restoring || data.color !== cached?.color) await persist(layer);
            console.info(`WME Geometries: Loaded ${fileExt}: ${features.length} features loaded; Labels: ${data.label ?? "(none)"}`);
        } catch (error) {
            try { await removeRuntime(layer); layer.li?.remove(); }
            catch (cleanup) {
                console.error("[WME Geometries] Import cleanup failed", cleanup);
                if (!layer.li) addLayerControls(layer);
                if (layer.persistenceNote) layer.persistenceNote.textContent = tr(" — incomplete; clear layer to retry cleanup", " — incompleta; remova a camada para tentar limpar novamente");
            }
            throw error;
        }
        if (!restoring && prefs.focusOnImport === "on") await focusLayer(layer);
    }
    function polygonSanitization(f: WGFeature<Extract<WGGeometry, {type: "Polygon"}>>): WGFeature {
        f = rewind.rewindFeature(f, "RFC7946") as typeof f;
        const resPolygonCoordinates: WGPosition[][] = [];
        for (const poly of f.geometry.coordinates) {
            const resSubPolyCoordinates: WGPosition[] = [];
            const positionMap = new Map<string, number[]>();
            for (let ix = 0; ix < poly.length - 1; ++ix) {
                const key = poly[ix].toString();
                if (positionMap.has(key)) positionMap.get(key)?.push(ix);
                else positionMap.set(key, [ix]);
                resSubPolyCoordinates.push(poly[ix]);
            }
            resSubPolyCoordinates.push(resSubPolyCoordinates[0]);
            let removeSpliced = false;
            positionMap.forEach((value, key, map) => {
                if (value.length > 1) {
                    if (value.length % 2 !== 0) {
                        const message = tr("Polygons with multiple intersections at the same vertex are not supported. They must be splittable into distinct polygons. Please contact the maintainers with the original data.", "Polígonos com múltiplas interseções no mesmo vértice não são suportados. Devem poder ser divididos em polígonos distintos. Contate os mantenedores com os dados originais.");
                        console.error(message);
                        throw new Error(message);
                    }
                    for (let vix = 0; vix < value.length; vix += 2) {
                        if (value[vix + 1] - value[vix] > 1) {
                            resPolygonCoordinates.push(resSubPolyCoordinates.slice(value[vix], value[vix + 1] + 1));
                        }
                        resSubPolyCoordinates.fill([], value[vix] + 1, value[vix + 1] + 1);
                        removeSpliced = true;
                    }
                }
            });
            if (removeSpliced) {
                for (let i = 0; i < resSubPolyCoordinates.length; ++i) {
                    if (resSubPolyCoordinates[i].length === 0) {
                        resSubPolyCoordinates.splice(i, 1);
                        --i;
                    }
                }
            }
            if (resSubPolyCoordinates.length > 3) resPolygonCoordinates.push(resSubPolyCoordinates);
        }
        return turf.polygon(resPolygonCoordinates, f.properties, { id: f.id }) as WGFeature;
    }
    function normalizeFeatures(source: unknown): WGFeature[] {
        if (!source || typeof source !== "object") throw new Error(tr("Invalid geometry data", "Dados de geometria inválidos"));
        // Turf is the existing parser/flattening boundary; validate its output before SDK use.
        const flattened = turf.flatten(source as Parameters<typeof turf.flatten>[0]).features;
        if (!Array.isArray(flattened) || !flattened.length) throw new Error(tr("No features loaded", "Nenhuma feição carregada"));
        function position(p: unknown): WGPosition {
            if (!Array.isArray(p) || p.length < 2 || !Number.isFinite(p[0]) || !Number.isFinite(p[1]) || Math.abs(p[0]) > 180 || Math.abs(p[1]) > 90) {
                throw new Error(tr("Invalid longitude/latitude; use geographic coordinates in degrees", "Longitude/latitude inválida; use coordenadas geográficas em graus"));
            }
            return [p[0], p[1]];
        }
        return flattened.map((f): WGFeature => {
            if (!f?.geometry) throw new Error(tr("Feature has no geometry", "Feição sem geometria"));
            const props = f.properties && typeof f.properties === "object" ? f.properties : {};
            const g = f.geometry;
            const geometryType: string = g.type;
            const common = {type: "Feature" as const, properties: {...props}};
            switch (g.type) {
                case "Point": return {...common, geometry: {type: "Point", coordinates: position(g.coordinates)}};
                case "LineString": {
                    const clean = g.coordinates.map(position);
                    if (clean.length < 2) throw new Error(tr("LineString needs at least two positions", "LineString exige ao menos duas posições"));
                    return {...common, geometry: {type: "LineString", coordinates: clean}};
                }
                case "Polygon": {
                    const clean = g.coordinates.map((ring: unknown[]) => {
                        const points = ring.map(position);
                        const end = points[points.length - 1];
                        if (points.length < 4 || points[0][0] !== end[0] || points[0][1] !== end[1]) throw new Error(tr("Invalid polygon ring", "Anel de polígono inválido"));
                        return points;
                    });
                    if (!clean.length) throw new Error(tr("Empty polygon", "Polígono vazio"));
                    return polygonSanitization({...common, geometry: {type: "Polygon", coordinates: clean}});
                }
                default: throw new Error(`${tr("Unsupported geometry", "Geometria não suportada")}: ${geometryType}`);
            }
        });
    }
    function parseFile(data: WGRecord) {
        if (typeof data.fileContent !== "string" || !data.fileContent.trim()) throw new Error(tr("File content is empty", "Arquivo vazio"));
        let source: unknown;
        function xml() {
            const doc = new DOMParser().parseFromString(data.fileContent, "application/xml");
            if (doc.getElementsByTagName("parsererror").length) throw new Error(tr("Malformed XML", "XML inválido"));
            return doc;
        }
        switch (data.fileExt) {
            case "GEOJSON": source = JSON.parse(data.fileContent); break;
            case "KML": source = toGeoJSON.kml(xml()); break;
            case "GPX": source = toGeoJSON.gpx(xml()); break;
            case "GML": xml(); source = gml2geojson.parseGML(data.fileContent); break;
            case "WKT": source = { type: "Feature", properties: { name: data.fileName }, geometry: Terraformer.wktToGeoJSON(data.fileContent) }; break;
            default: throw new Error(`${tr("Unsupported format", "Formato não suportado")}: ${data.fileExt}`);
        }
        return normalizeFeatures(source);
    }
    function labelText(value: unknown) {
        return ["string", "number", "boolean"].includes(typeof value) && (typeof value !== "number" || Number.isFinite(value)) ? String(value) : "";
    }
    async function renderFeatures(layer: WGLayer, attrib: WGLabel, color = layer.data?.color || "red") {
        await sdk.Map.removeAllFeaturesFromLayer({ layerName: layer.id });
        for (const [index, feature] of layer.features.entries()) {
            // Keep arbitrary imported attributes in layer.features; send only SDK-compatible
            // scalar display properties to the map. Never send nested source metadata.
            const f: WGSDKFeature = { type: "Feature", geometry: feature.geometry,
                id: `${layer.id}_${index + 1}`, properties: {
                    strokeColor: color, fillColor: color, labelOutlineColor: color,
                    label: attrib === null ? "" : labelText(feature.properties?.[attrib])
                }
            };
            await sdk.Map.addFeatureToLayer({ feature: f, layerName: layer.id });
        }
    }
    function addLayerControls(layer: WGImportedLayer) {
        const li = uiElement("li", "wg-layer-item");
        layer.li = li;
        li.id = `item-${layer.id}`;
        const details = uiElement("details", "wg-layer");
        details.open = false;
        layer.details = details;
        const summary = uiElement("summary", "wg-layer-summary");
        const title = uiElement("span", "wg-layer-name", layer.data.fileName);
        layer.layerTitle = title;
        const swatch = uiElement("span", "wg-swatch");
        swatch.setAttribute("aria-hidden", "true");
        layer.colorSwatch = swatch;
        const heading = uiElement("div", "wg-heading");
        const metadata = uiElement("div", "wg-layer-meta");
        const formatLink = uiElement("button", "wg-format-link", layer.data.fileExt);
        formatLink.type = "button";
        bilingual(formatLink, "Locate layer on map", "Localizar camada no mapa", "title");
        formatLink.addEventListener("click", event => {
            event.preventDefault();
            event.stopPropagation();
            void enqueue(tr("Locate layer", "Localizar camada"), () => focusLayer(layer));
        });
        const n = layer.features.length;
        metadata.append(formatLink, translated("span", "wg-feature-count",
            ` · ${n} ${n === 1 ? "feature" : "features"}`,
            ` · ${n} ${n === 1 ? "feição" : "feições"}`));
        if (Number.isFinite(layer.data.createdAt)) {
            metadata.appendChild(uiElement("span", "wg-age-separator", " · "));
            layer.ageLabel = uiElement("span", "wg-age", relativeTime(layer.data.createdAt));
            metadata.appendChild(layer.ageLabel);
        }
        layer.hiddenNote = uiElement("span", "wg-hidden-note");
        metadata.appendChild(layer.hiddenNote);
        layer.focusStatus = uiElement("div", "wg-focus-status");
        layer.focusStatus.setAttribute("role", "status");
        heading.append(title, metadata, layer.focusStatus);
        layer.persistenceNote = uiElement("span", "wg-persistence");
        heading.appendChild(layer.persistenceNote);
        summary.append(swatch, heading);
        details.appendChild(summary);
        const body = uiElement("div", "wg-layer-body");
        details.appendChild(body);
        li.appendChild(details);
        bilingual(li, ` · ${n} ${n === 1 ? "feature" : "features"}`, ` · ${n} ${n === 1 ? "feição" : "feições"}`, "title");
        body.appendChild(translated("span", "wg-field-title", "Label field", "Campo de rótulo"));
        const list = uiElement("ul", "geometries-cb-list wg-radio-list");
        list.id = `labels-${layer.id}`;
        const radios = new Map<WGLabel, HTMLInputElement>();
        for (const [index, attrib] of [null, ...layer.keys].entries()) {
            const item = uiElement("li", "wg-radio-row");
            const input = document.createElement("input");
            input.type = "radio";
            input.id = `${layer.id}-label-${index}`;
            input.name = `${layer.id}-labels`;
            input.checked = layer.data.label === attrib;
            radios.set(attrib, input);
            const label = document.createElement("label");
            label.htmlFor = input.id;
            if (attrib === null) bilingual(label, "(no labels)", "(sem rótulo)"); else label.textContent = attrib;
            label.className = "geometries-cb-label";
            input.addEventListener("change", () => {
                if (!input.checked) return;
                void enqueue(tr("Change labels", "Alterar rótulos"), async () => {
                    if (!layer.mapAdded || !geometryLayers.has(layer.id)) return;
                    const previous = layer.data.label;
                    try { await renderFeatures(layer, attrib); }
                    catch (error) {
                        const previousRadio = radios.get(previous); if (previousRadio) previousRadio.checked = true;
                        try { await renderFeatures(layer, previous); } catch (rollback) { console.error("Label rollback failed", rollback); }
                        throw error;
                    }
                    layer.data.label = attrib;
                    await persist(layer);
                });
            });
            item.append(input, label); list.appendChild(item);
        }
        body.appendChild(list);
        const colorRow = uiElement("div", "wg-color-row");
        colorRow.appendChild(translated("span", "wg-field-title", "Color", "Cor"));
        const colorSelect = uiElement("details", "wg-color-picker");
        colorSelect.id = `${layer.id}-color`;
        layer.colorSelect = colorSelect;
        const colorSummary = uiElement("summary", "wg-color-summary");
        bilingual(colorSummary, `Color of ${layer.data.fileName}`, `Cor de ${layer.data.fileName}`, "title");
        layer.colorCurrentSwatch = uiElement("span", "wg-color-chip");
        layer.colorCurrentName = uiElement("span", "wg-color-text");
        colorSummary.append(layer.colorCurrentSwatch, layer.colorCurrentName);
        const menu = uiElement("div", "wg-color-menu");
        layer.colorOptions = [];
        for (const color of palette) {
            const option = uiElement("button", "wg-color-option") as WGColorOption;
            option.type = "button";
            option.value = color;
            const chip = uiElement("span", "wg-color-chip");
            chip.style.backgroundColor = color;
            chip.setAttribute("aria-hidden", "true");
            option._wgColorName = uiElement("span", "wg-color-text", colorName(color));
            option.append(chip, option._wgColorName);
            option.addEventListener("click", () => {
                if (option.disabled) return;
                colorSelect.open = false;
                colorSummary.focus();
                void enqueue(tr("Change color", "Alterar cor"), () => changeLayerColor(layer, color));
            });
            menu.appendChild(option);
            layer.colorOptions.push(option);
        }
        colorSelect.addEventListener("keydown", event => {
            if (event.key === "Escape" && colorSelect.open) { colorSelect.open = false; colorSummary.focus(); event.stopPropagation(); }
        });
        colorSelect.append(colorSummary, menu);
        colorRow.appendChild(colorSelect);
        body.appendChild(colorRow);
        const button = document.createElement("button");
        button.type = "button";
        bilingual(button, "Remove layer", "Remover camada");
        button.className = "clear-layer-button wg-button wg-danger";
        layer.clearButton = button;
        button.addEventListener("click", () => void enqueue(tr("Clear layer", "Remover camada"), async () => {
            if (!geometryLayers.has(layer.id)) return;
            await clearLayer(layer); report("");
        }));
        const actions = uiElement("div", "wg-layer-actions");
        const visibility = uiElement("button", "wg-button wg-primary");
        visibility.type = "button";
        layer.visibilityButton = visibility;
        visibility.addEventListener("click", () => void enqueue(tr("Layer visibility", "Visibilidade da camada"), () => setVisibility(layer, layer.data.visible === false)));
        actions.append(visibility, button);
        body.appendChild(actions);
        refreshVisibilityControl(layer);
        geolist.prepend(li);
        refreshColorSelectors();
        refreshLayerCount();
    }
    async function removeGeometryLayers() {
        const failures = [];
        for (const layer of [...geometryLayers.values()]) {
            try { await clearLayer(layer); } catch (error) { failures.push(error); }
        }
        if (failures.length) throw new Error(`${failures.length}: ${tr("Some layers could not be cleared; retry Clear All", "Não foi possível remover algumas camadas; tente Limpar todas novamente")}`);
        // Explicit Clear All also forgets any saved file that failed to restore.
        await storageRequest("readwrite", store => store.clear());
        geolist.replaceChildren();
        refreshLayerCount();
        report("");
        report("", false, boundaryStatus);
    }
    await init();
}
