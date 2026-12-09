# Moka — navegador PWA para Android

Moka es una Progressive Web App instalable ("Añadir a pantalla de inicio") que funciona como capa de navegación propia: pestañas, búsqueda inteligente, favoritos, historial, descargas y página de inicio personalizable, con identidad cálida (marfil, crema, canela, moka, chocolate y dorado champagne) en tema claro y oscuro.

## Ejecutar

```bash
npm start                 # sirve la app y la API opcional en http://localhost:8080
```

Para instalarla en Android hace falta HTTPS. Sirven GitHub Pages, Netlify, Cloudflare Pages o cualquier hosting estático: basta con publicar la raíz del repositorio (ya está configurado para GitHub Pages). Solo si quieres la API opcional necesitas un hosting con Node, donde se ejecuta `server/server.mjs`. Abre la URL en Chrome para Android y usa **Instalar** (Moka muestra su propio botón) o el menú › *Añadir a pantalla de inicio*.

Otros scripts: `npm run icons` regenera los iconos PNG y `npm run screenshots` regenera las capturas del manifest (necesita el servidor en marcha). Los dos usan Playwright.

## App Android (motor propio, sin barra de Chrome)

`android/` es una app nativa en Kotlin que reutiliza la misma interfaz: la carga desde sus assets en un WebView transparente (la «shell») y muestra cada pestaña en su propio WebView debajo, con el motor Chromium del sistema. Así no hay Custom Tab ni barra de Chrome, y Moka controla URL, título, progreso, atrás/adelante, ventanas nuevas, vídeo a pantalla completa, subida de archivos, geolocalización y descargas (DownloadManager). Puede registrarse como navegador predeterminado. La interfaz detecta el puente `MokaAndroid` (`js/native.js`) y delega en él la navegación.

GitHub Actions (`.github/workflows/android.yml`) compila el APK en cada push y lo publica en la release `apk`: [descargar Moka.apk](https://github.com/yonathanpartida8/BrowserPG/releases/download/apk/Moka.apk). Para compilar en local: `cd android && gradle assembleRelease` con el SDK de Android instalado.

Límites honestos: el motor es el WebView de Android, no uno escrito desde cero; algunos inicios de sesión (Google) pueden rechazar navegadores basados en WebView; las pestañas privadas comparten cookies con las normales; la clave de firma `android/app/moka.keystore` es de desarrollo y está en el repositorio (para Play Store usa una propia guardada en secretos).

## Arquitectura

### El problema

Una PWA es una página web: no tiene motor de renderizado propio ni puede mostrar dentro de sí cualquier sitio. Un `iframe` no sirve como navegador universal. Google, YouTube, bancos, redes sociales y la mayoría de sitios grandes envían `X-Frame-Options` o `Content-Security-Policy: frame-ancestors` y bloquean la incrustación. Además, aunque una página se cargue en el iframe, la PWA no puede leer su URL, su título ni su contenido (política del mismo origen).

### La solución: una capa de navegación sobre el motor real de Chrome

```
┌──────────────────────── PWA Moka (standalone) ────────────────────────┐
│  Interfaz propia: pestañas · omnibox · inicio · favoritos · historial │
│  IndexedDB (datos locales) · Service Worker (interfaz sin conexión)   │
│                                                                       │
│  Motor por sitio:                                                     │
│   1. Pestaña del sistema (predeterminado) ──► Chrome Custom Tab /     │
│      Chrome. Funciona con cualquier web (sesiones, pagos, descargas). │
│   2. Vista integrada (iframe) ──► solo sitios que permiten incrustarse│
│                                                                       │
│  Opcional: servidor de apoyo /api/inspect ──► título real, tipo de    │
│  contenido y si el sitio admite la vista integrada (solo metadatos)   │
└───────────────────────────────────────────────────────────────────────┘
```

1. **Pestaña del sistema (predeterminado).** Al navegar, Moka registra la visita en su pestaña interna y abre la URL con el motor real de Chrome. En una PWA instalada en Android, se abre como una pestaña personalizada sobre Moka, y al cerrarla vuelves a la app. Funciona con todos los sitios, incluidos inicios de sesión, cookies, pagos, vídeos y descargas. En Ajustes se puede elegir abrir la app completa de Chrome (mediante un `intent://`).
2. **Vista integrada (iframe).** Se puede activar por sitio. Sirve para los que admiten incrustarse, como muchos blogs, documentación y sitios propios. Si un sitio la bloquea, Moka lo avisa y ofrece abrirlo fuera, y recuerda la preferencia para ese dominio.
3. **Servidor de apoyo opcional** (`server/server.mjs`, sin dependencias). Lee las cabeceras y el `<title>` de una URL y devuelve solo metadatos. Moka lo usa para mostrar títulos reales y para saber de antemano si un sitio admite la vista integrada. **No es un proxy**: no devuelve el contenido de otras webs. Bloquea IPs privadas o locales (protección SSRF), valida cada redirección y limita el tiempo y el tamaño de lo que lee. Nota: la comprobación de DNS y la petición posterior no son atómicas. Si lo expones a Internet, ponlo detrás de una autenticación o de un límite de peticiones.

**Descartado a propósito:**
- **Proxy de reescritura** (al estilo Ultraviolet): hace de proxy abierto, rompe inicios de sesión y CAPTCHAs, plantea problemas legales y de seguridad, y te convierte en intermediario de las contraseñas de tus usuarios.
- **Navegador remoto** (Chromium en un servidor que envía la imagen): es caro y tiene latencia.
- **App nativa con WebView** (Capacitor o una TWA con WebView): sí daría navegación integrada real, pero deja de ser una PWA. Es el siguiente paso si alguna vez se necesita.

### Qué es posible directamente en una PWA (y qué no)

| Función | Estado en Moka |
|---|---|
| Instalación, icono, splash, standalone, pantalla completa | ✅ Manifest completo; pantalla completa con la Fullscreen API desde el menú |
| Pestañas, historial, favoritos, inicio, búsqueda | ✅ Propios, en IndexedDB |
| Búsqueda en Google + sugerencias | ✅ Sugerencias por JSONP (se pueden desactivar; nunca en modo privado) |
| Atrás / adelante / recargar | ✅ Sobre el historial de cada pestaña de Moka. Dentro de la pestaña de Chrome actúan sus propios controles |
| Indicador de carga | ✅ Real en la vista integrada; breve al abrir una pestaña del sistema |
| Botón "atrás" de Android | ✅ Cierra paneles y retrocede en la pestaña |
| Recibir enlaces compartidos | ✅ `share_target` (Compartir › Moka) |
| Atajos del icono (pulsación larga) | ✅ Nueva, privada, favoritos, descargas |
| Interfaz sin conexión | ✅ Service Worker con precarga |
| Descargas con progreso | ✅ Si el servidor permite CORS. Si no, se delega en el gestor de descargas de Chrome (sin progreso en la app, y así se indica) |
| Abrir y compartir archivos | ✅ Visor propio para imagen, vídeo, audio y texto. Para el resto, Web Share con archivos, que permite abrirlos con otras apps |
| Leer la URL o el título de páginas abiertas en Chrome o en el iframe | ❌ Lo impide el navegador |
| Mostrar cualquier sitio dentro de la app | ❌ Depende del sitio (cabeceras anti‑iframe) |
| Bloqueador de anuncios, extensiones, inyectar scripts | ❌ |
| Ser el navegador predeterminado de Android | ❌ |
| Seguir descargando con la app cerrada | ❌ con fetch. La Background Fetch API de Chrome podría añadirse como mejora |

### Modo privado

En las pestañas privadas Moka no escribe historial, no persiste la pestaña y desactiva las sugerencias en línea. Las descargas hechas desde ellas viven solo en memoria. Las cookies de las páginas abiertas fuera las gestiona Chrome. Moka lo explica en la propia pestaña privada.

## Estructura

```
(raíz)
  css/app.css               paleta, temas claro/oscuro, animaciones, safe areas
  js/app.js                 arranque, dock, tema, SW, instalación, atajos/compartir
  js/tabs.js                pestañas (historial por pestaña, privadas en memoria)
  js/data.js  js/db.js      historial y favoritos en IndexedDB
  js/downloads.js           descargas (fetch + streams, CORS, cuota, compartir)
  js/search.js  js/url.js   búsqueda inteligente: URL/búsqueda, atajos, calculadora
  js/layers.js              paneles, hojas y diálogos integrados con "atrás"
  js/views/*.js             inicio, página, pestañas, buscador, menú, historial,
                            favoritos, descargas, ajustes
  icons/ fonts/ screenshots/ share/
server/server.mjs           servidor estático + API de metadatos (opcional)
tools/                      generación de iconos y capturas
```

Tipografías: Cormorant Garamond y Manrope (licencia OFL), incluidas localmente para que funcionen sin conexión.

## Búsqueda inteligente

- Distingue direcciones de búsquedas (`ejemplo.com`, `192.168.1.1`, `localhost:3000`).
- Sugerencias del historial y de los favoritos, ordenadas por frecuencia y antigüedad.
- Atajos: `yt`, `w`, `maps`, `img`, `tr`, `gh`, `ddg` seguidos del texto.
- Calculadora: `12*3+4`, `15%`, `2^10`.
- Motor de búsqueda configurable: Google (predeterminado), DuckDuckGo, Bing o Ecosia.

## Gestos

- Deslizar la barra de dirección a los lados cambia de pestaña.
- Mantener pulsado el botón de pestañas abre una pestaña nueva.
- En el administrador de pestañas, deslizar una tarjeta la cierra.
- Las hojas inferiores se cierran arrastrando hacia abajo.
