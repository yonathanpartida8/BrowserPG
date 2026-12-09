package app.moka.browser

import android.Manifest
import android.annotation.SuppressLint
import android.app.DownloadManager
import android.content.ActivityNotFoundException
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Environment
import android.os.Handler
import android.os.Looper
import android.os.Message
import android.provider.Settings
import android.util.Base64
import android.view.MotionEvent
import android.view.View
import android.view.ViewGroup
import android.view.WindowManager
import android.webkit.CookieManager
import android.webkit.GeolocationPermissions
import android.webkit.JavascriptInterface
import android.webkit.RenderProcessGoneDetail
import android.webkit.URLUtil
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.FrameLayout
import androidx.activity.ComponentActivity
import androidx.activity.OnBackPressedCallback
import androidx.activity.result.contract.ActivityResultContracts
import androidx.core.content.ContextCompat
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat
import androidx.webkit.WebSettingsCompat
import androidx.webkit.WebViewAssetLoader
import androidx.webkit.WebViewFeature
import org.json.JSONObject
import java.io.ByteArrayOutputStream
import kotlin.math.max
import kotlin.math.roundToInt

/**
 * Moka nativo.
 *
 * - La interfaz (barra, inicio, pestañas, menús…) es la misma web de Moka, servida
 *   desde los assets de la app en un WebView transparente ("shell") que ocupa toda
 *   la pantalla.
 * - Cada pestaña es un WebView propio debajo del shell. No hay barra de Chrome.
 * - Cuando no hay menús abiertos, los toques por debajo de la barra de Moka pasan
 *   directamente a la página (ShellView.passBelowPx).
 * - Ambos lados se hablan con mensajes JSON (MokaAndroid.postMessage / mokaNative.receive).
 */
class MainActivity : ComponentActivity() {

    private lateinit var root: FrameLayout
    private lateinit var pages: FrameLayout
    private lateinit var shell: ShellView
    private lateinit var assetLoader: WebViewAssetLoader

    private val tabs = LinkedHashMap<String, WebView>()
    private val privateTabs = HashSet<String>()
    private var activeTab: String? = null
    private var pagesHidden = true

    private var shellReady = false
    private val pending = ArrayList<String>()

    private var shellFull = true
    private var pageTopDp = 0f
    private var barDp = 0f
    private var immersive = false

    private var customView: View? = null
    private var customCallback: WebChromeClient.CustomViewCallback? = null
    private var fileCallback: ValueCallback<Array<Uri>>? = null
    private var pendingGeo: Pair<String, GeolocationPermissions.Callback>? = null

    private val handler = Handler(Looper.getMainLooper())
    private val density by lazy { resources.displayMetrics.density }
    private val dm by lazy { getSystemService(Context.DOWNLOAD_SERVICE) as DownloadManager }
    private val watching = HashMap<Long, String>()
    private var polling = false
    private var mobileUA = ""

    private val fileChooser = registerForActivityResult(ActivityResultContracts.StartActivityForResult()) { res ->
        fileCallback?.onReceiveValue(WebChromeClient.FileChooserParams.parseResult(res.resultCode, res.data))
        fileCallback = null
    }

    private val locationPermission = registerForActivityResult(ActivityResultContracts.RequestMultiplePermissions()) { result ->
        pendingGeo?.let { (origin, cb) -> cb.invoke(origin, result.values.any { it }, false) }
        pendingGeo = null
    }

    // ------------------------------------------------------------------ ciclo de vida

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

        WindowCompat.setDecorFitsSystemWindows(window, false)
        if (Build.VERSION.SDK_INT >= 28) {
            window.attributes.layoutInDisplayCutoutMode = WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES
        }

        root = FrameLayout(this)
        pages = FrameLayout(this)
        shell = ShellView(this)
        root.addView(pages, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT))
        root.addView(shell, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT))
        root.setBackgroundColor(ContextCompat.getColor(this, R.color.moka_bg))
        setContentView(root)

        // Pantalla completa: sin barra de estado. Se respeta el recorte de cámara y el teclado.
        ViewCompat.setOnApplyWindowInsetsListener(root) { v, insets ->
            val bars = insets.getInsets(WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout())
            val ime = insets.getInsets(WindowInsetsCompat.Type.ime())
            v.setPadding(bars.left, bars.top, bars.right, max(bars.bottom, ime.bottom))
            WindowInsetsCompat.CONSUMED
        }
        applySystemBars()

        setupShell()
        handleIntent(intent)

        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() {
                when {
                    customView != null -> hideCustomView()
                    !shellReady -> finish()
                    else -> emit(JSONObject().put("type", "back"))
                }
            }
        })
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        handleIntent(intent)
    }

    override fun onPause() {
        super.onPause()
        CookieManager.getInstance().flush()
        activeTab?.let { tabs[it]?.onPause() }
    }

    override fun onResume() {
        super.onResume()
        activeTab?.let { tabs[it]?.onResume() }
        applySystemBars()
    }

    override fun onDestroy() {
        handler.removeCallbacksAndMessages(null)
        tabs.values.forEach { it.destroy() }
        tabs.clear()
        shell.destroy()
        super.onDestroy()
    }

    private fun handleIntent(intent: Intent?) {
        intent ?: return
        val text = when (intent.action) {
            Intent.ACTION_VIEW -> intent.dataString
            Intent.ACTION_SEND -> intent.getStringExtra(Intent.EXTRA_TEXT)
            Intent.ACTION_WEB_SEARCH -> intent.getStringExtra("query")
            else -> null
        }
        if (!text.isNullOrBlank()) emit(JSONObject().put("type", "open").put("text", text))
    }

    // ------------------------------------------------------------------ interfaz (shell)

    @SuppressLint("SetJavaScriptEnabled", "JavascriptInterface")
    private fun setupShell() {
        assetLoader = WebViewAssetLoader.Builder()
            .addPathHandler("/assets/", WebViewAssetLoader.AssetsPathHandler(this))
            .build()

        shell.setBackgroundColor(Color.TRANSPARENT)
        shell.isVerticalScrollBarEnabled = false
        shell.overScrollMode = View.OVER_SCROLL_NEVER
        with(shell.settings) {
            javaScriptEnabled = true
            domStorageEnabled = true
            databaseEnabled = true
            allowFileAccess = false
            allowContentAccess = false
            mediaPlaybackRequiresUserGesture = true
            textZoom = 100
        }
        shell.addJavascriptInterface(Bridge(), "MokaAndroid")
        shell.webViewClient = object : WebViewClient() {
            override fun shouldInterceptRequest(view: WebView, request: WebResourceRequest): WebResourceResponse? =
                assetLoader.shouldInterceptRequest(request.url)

            override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
                if (request.url.host == ASSET_HOST) return false
                // Un enlace de la interfaz que sale de Moka se abre en una pestaña.
                emit(JSONObject().put("type", "open").put("url", request.url.toString()))
                return true
            }
        }
        shell.webChromeClient = object : WebChromeClient() {
            override fun onShowFileChooser(view: WebView, callback: ValueCallback<Array<Uri>>, params: FileChooserParams): Boolean =
                openFileChooser(callback, params)
        }
        shell.loadUrl("https://$ASSET_HOST/assets/www/index.html")
    }

    inner class Bridge {
        @JavascriptInterface
        fun postMessage(json: String) {
            handler.post {
                try { onMessage(JSONObject(json)) } catch (e: Exception) { e.printStackTrace() }
            }
        }
    }

    private fun emit(msg: JSONObject) {
        val js = msg.toString()
        if (!shellReady) { pending.add(js); return }
        shell.evaluateJavascript("window.mokaNative&&window.mokaNative.receive($js)", null)
    }

    private fun onMessage(m: JSONObject) {
        val tabId = m.optString("tabId")
        when (m.optString("type")) {
            "ready" -> {
                shellReady = true
                pending.forEach { shell.evaluateJavascript("window.mokaNative&&window.mokaNative.receive($it)", null) }
                pending.clear()
            }
            "layout" -> {
                shellFull = m.optString("mode") == "full"
                pageTopDp = m.optDouble("top", 0.0).toFloat()
                barDp = m.optDouble("bar", 0.0).toFloat()
                applyLayout()
            }
            "show" -> showTab(tabId, m.optString("url"), m.optBoolean("private"), m.optBoolean("desktop"), false)
            "navigate" -> showTab(tabId, m.optString("url"), m.optBoolean("private"), m.optBoolean("desktop"), true)
            "hidePages" -> {
                pagesHidden = true
                pages.visibility = View.INVISIBLE
                activeTab?.let { tabs[it]?.onPause() }
                applyLayout()
            }
            "back" -> tabs[tabId]?.let { if (it.canGoBack()) it.goBack() }
            "forward" -> tabs[tabId]?.let { if (it.canGoForward()) it.goForward() }
            "reload" -> tabs[tabId]?.reload()
            "stop" -> tabs[tabId]?.stopLoading()
            "close" -> closeTab(tabId)
            "desktop" -> tabs[tabId]?.let { setDesktop(it, m.optBoolean("on")); it.reload() }
            "thumb" -> captureThumb(tabId)
            "theme" -> applyTheme(m.optString("bg", "#F5EFE6"), m.optBoolean("dark"))
            "immersive" -> { immersive = m.optBoolean("on"); applySystemBars() }
            "share" -> share(m.optString("text"), m.optString("title"))
            "external" -> openExternal(m.optString("url"))
            "download" -> startDownload(m.optString("id").ifEmpty { null }, m.optString("url"), m.optString("name"), null, null, -1)
            "dlWatch" -> watch(m.optLong("nativeId"), m.optString("id"))
            "dlOpen" -> openDownload(m.optLong("nativeId"))
            "dlShare" -> shareDownload(m.optLong("nativeId"))
            "dlRemove" -> try { dm.remove(m.optLong("nativeId")) } catch (_: Exception) {}
            "clearCookies" -> {
                CookieManager.getInstance().removeAllCookies(null)
                CookieManager.getInstance().flush()
                tabs.values.forEach { it.clearCache(true) }
            }
            "defaultBrowser" -> openDefaultBrowserSettings()
            "exit" -> moveTaskToBack(true)
        }
    }

    // ------------------------------------------------------------------ disposición

    private fun applyLayout() {
        val lp = pages.layoutParams as FrameLayout.LayoutParams
        val top = (pageTopDp * density).roundToInt()
        if (lp.topMargin != top) {
            lp.topMargin = top
            pages.layoutParams = lp
        }
        // En modo "barra", los toques por debajo de la barra van directos a la página.
        shell.passBelowPx = if (shellFull || pagesHidden) -1 else (barDp * density).roundToInt()
    }

    private fun applyTheme(bg: String, dark: Boolean) {
        val color = try { Color.parseColor(bg) } catch (_: Exception) { Color.parseColor("#F5EFE6") }
        root.setBackgroundColor(color)
        window.setBackgroundDrawable(null)
        @Suppress("DEPRECATION")
        window.navigationBarColor = color
        @Suppress("DEPRECATION")
        window.statusBarColor = color
        val ctl = WindowCompat.getInsetsController(window, window.decorView)
        ctl.isAppearanceLightNavigationBars = !dark
        ctl.isAppearanceLightStatusBars = !dark
    }

    private fun applySystemBars() {
        val ctl = WindowCompat.getInsetsController(window, window.decorView)
        ctl.systemBarsBehavior = WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
        if (immersive || customView != null) {
            ctl.hide(WindowInsetsCompat.Type.systemBars())
        } else {
            ctl.hide(WindowInsetsCompat.Type.statusBars())
            ctl.show(WindowInsetsCompat.Type.navigationBars())
        }
    }

    // ------------------------------------------------------------------ pestañas

    @SuppressLint("SetJavaScriptEnabled")
    private fun ensureTab(id: String, isPrivate: Boolean): WebView {
        tabs[id]?.let { return it }
        val w = WebView(this)
        w.setBackgroundColor(Color.WHITE)
        with(w.settings) {
            javaScriptEnabled = true
            domStorageEnabled = true
            databaseEnabled = true
            loadWithOverviewMode = true
            useWideViewPort = true
            builtInZoomControls = true
            displayZoomControls = false
            setSupportZoom(true)
            setSupportMultipleWindows(true)
            javaScriptCanOpenWindowsAutomatically = false
            mixedContentMode = WebSettings.MIXED_CONTENT_COMPATIBILITY_MODE
            allowFileAccess = false
            allowContentAccess = false
            mediaPlaybackRequiresUserGesture = false
            // Sin la marca "; wv": muchos sitios sirven así su versión completa.
            userAgentString = userAgentString.replace("; wv", "").replace(Regex("Version/\\d+(\\.\\d+)* "), "")
            if (isPrivate) cacheMode = WebSettings.LOAD_NO_CACHE
        }
        if (mobileUA.isEmpty()) mobileUA = w.settings.userAgentString
        if (WebViewFeature.isFeatureSupported(WebViewFeature.REQUESTED_WITH_HEADER_ALLOW_LIST)) {
            WebSettingsCompat.setRequestedWithHeaderOriginAllowList(w.settings, emptySet())
        }
        CookieManager.getInstance().setAcceptCookie(true)
        CookieManager.getInstance().setAcceptThirdPartyCookies(w, true)
        w.webViewClient = PageClient(id)
        w.webChromeClient = PageChrome(id)
        w.setDownloadListener { url, ua, disposition, mime, length ->
            startDownload(null, url, URLUtil.guessFileName(url, disposition, mime), ua, mime, length)
        }
        w.visibility = View.INVISIBLE
        pages.addView(w, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT))
        tabs[id] = w
        if (isPrivate) privateTabs.add(id)
        return w
    }

    private fun showTab(id: String, url: String, isPrivate: Boolean, desktop: Boolean, load: Boolean) {
        if (id.isEmpty()) return
        val w = ensureTab(id, isPrivate)
        val desktopNow = w.settings.userAgentString.contains("X11; Linux")
        if (desktop != desktopNow) setDesktop(w, desktop)
        if (activeTab != id) activeTab?.let { tabs[it]?.onPause() }
        activeTab = id
        pagesHidden = false
        pages.visibility = View.VISIBLE
        for ((k, v) in tabs) v.visibility = if (k == id) View.VISIBLE else View.INVISIBLE
        w.onResume()
        if (url.isNotEmpty() && (load || w.url == null)) w.loadUrl(url)
        else emitPage(id, w, "state")
        applyLayout()
    }

    private fun closeTab(id: String) {
        val w = tabs.remove(id) ?: return
        privateTabs.remove(id)
        pages.removeView(w)
        w.stopLoading()
        w.destroy()
        if (activeTab == id) activeTab = null
    }

    private fun setDesktop(w: WebView, on: Boolean) {
        w.settings.userAgentString = if (on)
            "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36"
        else mobileUA
        w.settings.useWideViewPort = true
        w.settings.loadWithOverviewMode = true
    }

    private fun emitPage(id: String, w: WebView, event: String, progress: Int = w.progress) {
        emit(JSONObject()
            .put("type", "page").put("tabId", id).put("event", event)
            .put("url", w.url ?: "").put("title", w.title ?: "")
            .put("progress", progress)
            .put("canBack", w.canGoBack()).put("canForward", w.canGoForward()))
    }

    private inner class PageClient(val id: String) : WebViewClient() {
        override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
            val uri = request.url
            val scheme = uri.scheme?.lowercase() ?: return false
            if (scheme in setOf("http", "https", "about", "data", "blob", "javascript", "file")) return false
            // intent://, tel:, mailto:, whatsapp:, market:… → la app correspondiente.
            try {
                val intent = if (scheme == "intent") Intent.parseUri(uri.toString(), Intent.URI_INTENT_SCHEME)
                else Intent(Intent.ACTION_VIEW, uri)
                intent.addCategory(Intent.CATEGORY_BROWSABLE)
                intent.component = null
                intent.selector = null
                try {
                    startActivity(intent)
                } catch (e: ActivityNotFoundException) {
                    val fallback = intent.getStringExtra("browser_fallback_url")
                    if (!fallback.isNullOrEmpty()) view.loadUrl(fallback)
                    else emit(JSONObject().put("type", "toast").put("text", "No hay ninguna app para abrir este enlace").put("icon", "alert"))
                }
            } catch (_: Exception) { }
            return true
        }

        override fun onPageStarted(view: WebView, url: String?, favicon: Bitmap?) = emitPage(id, view, "start", 8)

        override fun onPageFinished(view: WebView, url: String?) {
            emitPage(id, view, "finish", 100)
            handler.postDelayed({ if (activeTab == id && !pagesHidden) captureThumb(id) }, 700)
        }

        override fun doUpdateVisitedHistory(view: WebView, url: String?, isReload: Boolean) {
            if (url != null && !isReload) {
                emit(JSONObject().put("type", "url").put("tabId", id).put("url", url).put("title", view.title ?: ""))
            }
            emitPage(id, view, "state")
        }

        override fun onRenderProcessGone(view: WebView, detail: RenderProcessGoneDetail): Boolean {
            closeTab(id)
            emit(JSONObject().put("type", "crash").put("tabId", id))
            return true
        }
    }

    private inner class PageChrome(val id: String) : WebChromeClient() {
        override fun onProgressChanged(view: WebView, newProgress: Int) = emitPage(id, view, "progress", newProgress)

        override fun onReceivedTitle(view: WebView, title: String?) {
            if (!title.isNullOrBlank()) emit(JSONObject().put("type", "title").put("tabId", id).put("title", title))
        }

        // target="_blank" y window.open → nueva pestaña de Moka.
        override fun onCreateWindow(view: WebView, isDialog: Boolean, isUserGesture: Boolean, resultMsg: Message): Boolean {
            val temp = WebView(this@MainActivity)
            var done = false
            fun take(url: String?) {
                if (done || url.isNullOrEmpty() || url == "about:blank") return
                done = true
                emit(JSONObject().put("type", "newTab").put("tabId", id).put("url", url))
                handler.post { temp.destroy() }
            }
            temp.webViewClient = object : WebViewClient() {
                override fun shouldOverrideUrlLoading(v: WebView, r: WebResourceRequest): Boolean { take(r.url.toString()); return true }
                override fun onPageStarted(v: WebView, url: String?, favicon: Bitmap?) { take(url); v.stopLoading() }
            }
            (resultMsg.obj as WebView.WebViewTransport).webView = temp
            resultMsg.sendToTarget()
            return true
        }

        // Vídeo a pantalla completa (YouTube, etc.).
        override fun onShowCustomView(view: View, callback: CustomViewCallback) {
            if (customView != null) { callback.onCustomViewHidden(); return }
            customView = view
            customCallback = callback
            root.addView(view, FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT))
            view.setBackgroundColor(Color.BLACK)
            applySystemBars()
        }

        override fun onHideCustomView() = hideCustomView()

        override fun onShowFileChooser(view: WebView, callback: ValueCallback<Array<Uri>>, params: FileChooserParams): Boolean =
            openFileChooser(callback, params)

        override fun onGeolocationPermissionsShowPrompt(origin: String, callback: GeolocationPermissions.Callback) {
            val granted = ContextCompat.checkSelfPermission(this@MainActivity, Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED ||
                ContextCompat.checkSelfPermission(this@MainActivity, Manifest.permission.ACCESS_COARSE_LOCATION) == PackageManager.PERMISSION_GRANTED
            if (granted) { callback.invoke(origin, true, false); return }
            pendingGeo = origin to callback
            locationPermission.launch(arrayOf(Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION))
        }
    }

    private fun hideCustomView() {
        val v = customView ?: return
        root.removeView(v)
        customView = null
        customCallback?.onCustomViewHidden()
        customCallback = null
        applySystemBars()
    }

    private fun openFileChooser(callback: ValueCallback<Array<Uri>>, params: WebChromeClient.FileChooserParams): Boolean {
        fileCallback?.onReceiveValue(null)
        fileCallback = callback
        return try {
            fileChooser.launch(params.createIntent())
            true
        } catch (_: Exception) {
            fileCallback = null
            false
        }
    }

    // Miniatura real para el administrador de pestañas.
    private fun captureThumb(id: String) {
        val w = tabs[id] ?: return
        if (w.width <= 0 || w.height <= 0 || w.visibility != View.VISIBLE) return
        try {
            val scale = 0.32f
            val width = (w.width * scale).roundToInt()
            val height = minOf((w.height * scale).roundToInt(), (width * 4) / 3)
            val bmp = Bitmap.createBitmap(width, height, Bitmap.Config.ARGB_8888)
            val canvas = Canvas(bmp)
            canvas.drawColor(Color.WHITE)
            canvas.scale(scale, scale)
            canvas.translate(-w.scrollX.toFloat(), -w.scrollY.toFloat())
            w.draw(canvas)
            val out = ByteArrayOutputStream()
            bmp.compress(Bitmap.CompressFormat.JPEG, 62, out)
            bmp.recycle()
            val data = "data:image/jpeg;base64," + Base64.encodeToString(out.toByteArray(), Base64.NO_WRAP)
            emit(JSONObject().put("type", "thumb").put("tabId", id).put("data", data))
        } catch (_: Throwable) { }
    }

    // ------------------------------------------------------------------ descargas

    private fun startDownload(jsId: String?, url: String, name: String?, ua: String?, mime: String?, length: Long) {
        val id = jsId
        try {
            val uri = Uri.parse(url)
            val scheme = uri.scheme?.lowercase()
            if (scheme != "http" && scheme != "https") {
                emitDl(id ?: "x${System.currentTimeMillis()}", -1, url, name ?: "archivo", "error", 0, -1, mime,
                    "Este tipo de enlace no se puede descargar.", jsId == null)
                return
            }
            val fileName = (if (!name.isNullOrBlank()) name else URLUtil.guessFileName(url, null, mime)).replace('/', '_')
            val req = DownloadManager.Request(uri)
                .setTitle(fileName)
                .setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED)
            if (!mime.isNullOrBlank()) req.setMimeType(mime)
            CookieManager.getInstance().getCookie(url)?.let { req.addRequestHeader("Cookie", it) }
            req.addRequestHeader("User-Agent", ua ?: mobileUA.ifEmpty { WebSettings.getDefaultUserAgent(this) })
            if (Build.VERSION.SDK_INT >= 29) req.setDestinationInExternalPublicDir(Environment.DIRECTORY_DOWNLOADS, fileName)
            else req.setDestinationInExternalFilesDir(this, Environment.DIRECTORY_DOWNLOADS, fileName)
            val nid = dm.enqueue(req)
            val finalId = id ?: "n$nid"
            emitDl(finalId, nid, url, fileName, "downloading", 0, length, mime, "", jsId == null)
            watch(nid, finalId)
        } catch (e: Exception) {
            emitDl(id ?: "x${System.currentTimeMillis()}", -1, url, name ?: "archivo", "error", 0, -1, mime,
                "No se pudo iniciar la descarga.", jsId == null)
        }
    }

    private fun emitDl(id: String, nid: Long, url: String?, name: String?, status: String, received: Long, size: Long, mime: String?, error: String, created: Boolean) {
        val o = JSONObject().put("type", "dl").put("id", id).put("status", status).put("received", received)
        if (nid >= 0) o.put("nativeId", nid)
        if (url != null) o.put("url", url)
        if (name != null) o.put("name", name)
        if (size > 0) o.put("size", size)
        if (!mime.isNullOrEmpty()) o.put("mime", mime)
        if (error.isNotEmpty()) o.put("error", error)
        if (created) o.put("created", true)
        emit(o)
    }

    private fun watch(nid: Long, id: String) {
        if (nid < 0) return
        watching[nid] = id
        if (!polling) { polling = true; handler.post(poll) }
    }

    private val poll = object : Runnable {
        override fun run() {
            if (watching.isEmpty()) { polling = false; return }
            val ids = watching.keys.toLongArray()
            val found = HashSet<Long>()
            try {
                dm.query(DownloadManager.Query().setFilterById(*ids))?.use { c ->
                    while (c.moveToNext()) {
                        val nid = c.getLong(c.getColumnIndexOrThrow(DownloadManager.COLUMN_ID))
                        found.add(nid)
                        val st = c.getInt(c.getColumnIndexOrThrow(DownloadManager.COLUMN_STATUS))
                        val got = c.getLong(c.getColumnIndexOrThrow(DownloadManager.COLUMN_BYTES_DOWNLOADED_SO_FAR))
                        val total = c.getLong(c.getColumnIndexOrThrow(DownloadManager.COLUMN_TOTAL_SIZE_BYTES))
                        val mime = c.getString(c.getColumnIndexOrThrow(DownloadManager.COLUMN_MEDIA_TYPE))
                        val reason = c.getInt(c.getColumnIndexOrThrow(DownloadManager.COLUMN_REASON))
                        val status = when (st) {
                            DownloadManager.STATUS_SUCCESSFUL -> "done"
                            DownloadManager.STATUS_FAILED -> "error"
                            else -> "downloading"
                        }
                        val error = if (st == DownloadManager.STATUS_FAILED) downloadError(reason) else ""
                        emitDl(watching[nid] ?: continue, nid, null, null, status, got, total, mime, error, false)
                        if (st == DownloadManager.STATUS_SUCCESSFUL || st == DownloadManager.STATUS_FAILED) watching.remove(nid)
                    }
                }
            } catch (_: Exception) { }
            for (nid in ids) if (nid !in found) {
                watching.remove(nid)?.let { emitDl(it, nid, null, null, "canceled", 0, -1, null, "Cancelada.", false) }
            }
            handler.postDelayed(this, 500)
        }
    }

    private fun downloadError(reason: Int): String = when (reason) {
        DownloadManager.ERROR_INSUFFICIENT_SPACE -> "No hay espacio suficiente."
        DownloadManager.ERROR_HTTP_DATA_ERROR, DownloadManager.ERROR_CANNOT_RESUME -> "Se perdió la conexión."
        DownloadManager.ERROR_TOO_MANY_REDIRECTS -> "Demasiadas redirecciones."
        DownloadManager.ERROR_DEVICE_NOT_FOUND -> "Almacenamiento no disponible."
        in 400..599 -> "El servidor respondió $reason."
        else -> "La descarga falló ($reason)."
    }

    private fun openDownload(nid: Long) {
        try {
            val uri = dm.getUriForDownloadedFile(nid) ?: throw IllegalStateException()
            val mime = dm.getMimeTypeForDownloadedFile(nid) ?: "*/*"
            val intent = Intent(Intent.ACTION_VIEW).setDataAndType(uri, mime)
                .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_ACTIVITY_NEW_TASK)
            startActivity(intent)
        } catch (_: ActivityNotFoundException) {
            emit(JSONObject().put("type", "toast").put("text", "No hay ninguna app para abrir este archivo").put("icon", "alert"))
        } catch (_: Exception) {
            emit(JSONObject().put("type", "toast").put("text", "El archivo ya no está disponible").put("icon", "alert"))
        }
    }

    private fun shareDownload(nid: Long) {
        try {
            val uri = dm.getUriForDownloadedFile(nid) ?: throw IllegalStateException()
            val mime = dm.getMimeTypeForDownloadedFile(nid) ?: "*/*"
            val send = Intent(Intent.ACTION_SEND).setType(mime).putExtra(Intent.EXTRA_STREAM, uri)
                .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
            startActivity(Intent.createChooser(send, null))
        } catch (_: Exception) {
            emit(JSONObject().put("type", "toast").put("text", "No se pudo compartir el archivo").put("icon", "alert"))
        }
    }

    // ------------------------------------------------------------------ utilidades

    private fun share(text: String, title: String) {
        val send = Intent(Intent.ACTION_SEND).setType("text/plain").putExtra(Intent.EXTRA_TEXT, text)
        if (title.isNotEmpty()) send.putExtra(Intent.EXTRA_SUBJECT, title)
        try { startActivity(Intent.createChooser(send, null)) } catch (_: Exception) { }
    }

    private fun openExternal(url: String) {
        try {
            val intent = Intent(Intent.ACTION_VIEW, Uri.parse(url)).addCategory(Intent.CATEGORY_BROWSABLE)
            startActivity(Intent.createChooser(intent, null))
        } catch (_: Exception) { }
    }

    private fun openDefaultBrowserSettings() {
        try {
            startActivity(Intent(Settings.ACTION_MANAGE_DEFAULT_APPS_SETTINGS))
        } catch (_: Exception) {
            try { startActivity(Intent(Settings.ACTION_SETTINGS)) } catch (_: Exception) { }
        }
    }

    companion object {
        const val ASSET_HOST = "appassets.androidplatform.net"
    }
}

/** WebView de la interfaz: deja pasar a la página los toques por debajo de la barra. */
class ShellView(context: Context) : WebView(context) {
    var passBelowPx = -1
    private var passing = false

    @SuppressLint("ClickableViewAccessibility")
    override fun dispatchTouchEvent(ev: MotionEvent): Boolean {
        if (ev.actionMasked == MotionEvent.ACTION_DOWN) passing = passBelowPx >= 0 && ev.y > passBelowPx
        return if (passing) false else super.dispatchTouchEvent(ev)
    }
}
