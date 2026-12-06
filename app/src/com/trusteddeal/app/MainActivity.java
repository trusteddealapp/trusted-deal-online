package com.trusteddeal.app;

import android.app.Activity;
import android.app.DownloadManager;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Environment;
import android.webkit.JavascriptInterface;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebView;
import android.webkit.WebViewClient;

import org.json.JSONObject;

import java.io.BufferedReader;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.net.HttpURLConnection;
import java.net.URL;

/**
 * Trusted Deal APK v1.3 — WebView shell around the bundled web app
 * (assets/index.html — Sign Up order Full Name / Mobile / Email /
 * Code+Send OTP with 60-second countdown / Password / Confirm Password,
 * Login with Email Address; Home with Chat Box placeholder).
 *
 * NEW in v1.3:
 * 1) Sign Up / Login are wired to the live Trusted Deal server
 *    (signup + login + OTP endpoints) — accounts are now saved
 *    on the server. OTP codes are emailed by the server only;
 *    no code is generated or shown in the app. If the server has
 *    no email provider yet, the account is still created and is
 *    clearly labelled as unverified email.
 * 2) In-app update (unchanged from v1.2, kept exactly): on open
 *    (with internet ON) the app fetches version.json from Google
 *    Drive (public link), compares latestVersionCode with the
 *    installed versionCode (6), and if a
 *    newer version exists it shows the green "New Update Available"
 *    banner with Update and Later buttons on EVERY screen (Sign Up,
 *    Login, Home). Tap Update: the new APK is
 *    downloaded (DownloadManager, direct Drive link with confirm=t)
 *    and Android shows the Install screen. Android does NOT allow a
 *    fully silent install for a sideloaded APK — the user must tap
 *    Install once, and the phone asks once to allow installs from
 *    this app. No internet = no check, app works normally.
 *    A "Check for Update" button on Home re-runs the check on demand.
 * 2) Launcher icon: same locked logo, artwork height now 80% of the
 *    icon (v1.1 was 65% = too small, v1.0 was ~95% = too big).
 * No FCM. Sign Up / Login / OTP go to the live server (see
 * assets/index.html API_BASE). The update check still uses the
 * public version.json file on Google Drive, as in v1.2.
 */
public class MainActivity extends Activity {
    private static final int CURRENT_VERSION_CODE = 31;
    private static final String CURRENT_VERSION_NAME = "1.4.26";
    private static final String VERSION_URL =
            "https://drive.google.com/uc?export=download&id=1jo5doNIfFBq_0ssng4Udd03HiMETwk5N";
    private static final String APK_FOLDER_URL =
            "https://drive.google.com/drive/folders/1pXlvcfpe0CGRC0oQ4o0nn8ISAiYROSsm";

    private WebView webView;
    private ValueCallback<Uri[]> fileChooserCallback;
    private static final int FILE_CHOOSER_REQUEST = 1001;
    private long updateDownloadId = -1;
    private String updateDownloadName = "TrustedDeal-update.apk";
    private boolean updateCheckDone = false;

    private final BroadcastReceiver downloadReceiver = new BroadcastReceiver() {
        @Override
        public void onReceive(Context context, Intent intent) {
            if (!DownloadManager.ACTION_DOWNLOAD_COMPLETE.equals(intent.getAction())) return;
            long id = intent.getLongExtra(DownloadManager.EXTRA_DOWNLOAD_ID, -1);
            if (id != updateDownloadId) return;
            updateDownloadId = -1;
            DownloadManager dm = (DownloadManager) getSystemService(DOWNLOAD_SERVICE);
            if (dm == null) {
                jsStatus("Download finished. Please install it from your Downloads folder.");
                return;
            }
            // Drive sometimes answers an APK link with its virus-scan
            // warning HTML page instead of the APK. Only launch the
            // installer when the downloaded file really is an APK
            // (ZIP files start with the bytes 'P' 'K').
            boolean isApk = false;
            try {
                Uri fileUri = dm.getUriForDownloadedFile(id);
                if (fileUri != null) {
                    InputStream in = getContentResolver().openInputStream(fileUri);
                    if (in != null) {
                        int b1 = in.read();
                        int b2 = in.read();
                        isApk = (b1 == 'P' && b2 == 'K');
                        in.close();
                    }
                }
            } catch (Exception ignored) {
                isApk = false;
            }
            if (!isApk) {
                jsStatus("The download did not return the APK file. Please tap 'Open APK folder on Drive' below and download it from there.");
                return;
            }
            try {
                Uri uri = dm.getUriForDownloadedFile(id);
                if (uri == null) {
                    jsStatus("Download finished. Please install it from your Downloads folder.");
                    return;
                }
                Intent install = new Intent(Intent.ACTION_VIEW);
                install.setDataAndType(uri, "application/vnd.android.package-archive");
                install.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_GRANT_READ_URI_PERMISSION);
                startActivity(install);
                jsStatus("Download finished — tap Install on the next screen.");
            } catch (Exception e) {
                jsStatus("Download finished. Please install it from your Downloads folder.");
            }
        }
    };

    private void jsStatus(final String text) {
        runOnUiThread(new Runnable() {
            @Override
            public void run() {
                if (webView != null) {
                    webView.evaluateJavascript(
                            "window.__updateStatus && window.__updateStatus(" + JSONObject.quote(text) + ")", null);
                }
            }
        });
    }

    /** Fetch version.json natively (no CORS limits) and show the banner if newer. */
    private void checkUpdateNative(final boolean manual) {
        new Thread(new Runnable() {
            @Override
            public void run() {
                try {
                    HttpURLConnection c = (HttpURLConnection) new URL(VERSION_URL).openConnection();
                    c.setConnectTimeout(10000);
                    c.setReadTimeout(10000);
                    c.setInstanceFollowRedirects(true);
                    c.setRequestProperty("User-Agent", "TrustedDeal/1.3");
                    InputStream in = c.getInputStream();
                    BufferedReader r = new BufferedReader(new InputStreamReader(in, "UTF-8"));
                    StringBuilder sb = new StringBuilder();
                    String line;
                    while ((line = r.readLine()) != null) sb.append(line);
                    r.close();
                    JSONObject j = new JSONObject(sb.toString());
                    final int latest = j.optInt("latestVersionCode", CURRENT_VERSION_CODE);
                    final String vName = j.optString("latestVersionName", "");
                    final String apkUrl = j.optString("apkUrl", APK_FOLDER_URL);
                    final String apkName = j.optString("apkName", "TrustedDeal-update.apk");
                    final String msg = j.optString("updateMessage", "");
                    if (latest > CURRENT_VERSION_CODE) {
                        final String js = "window.__showUpdateBanner && window.__showUpdateBanner("
                                + JSONObject.quote(vName) + ","
                                + JSONObject.quote(apkUrl) + ","
                                + JSONObject.quote(apkName) + ","
                                + JSONObject.quote(msg) + ")";
                        runOnUiThread(new Runnable() {
                            @Override
                            public void run() {
                                if (webView != null) webView.evaluateJavascript(js, null);
                            }
                        });
                    } else if (manual) {
                        jsStatus("You already have the latest version (Version " + CURRENT_VERSION_NAME + ").");
                    }
                } catch (Exception e) {
                    if (manual) {
                        jsStatus("Could not check for updates. Please check your internet, or open the APK folder on Drive below.");
                    }
                }
            }
        }).start();
    }

    /** JavaScript bridge used by the web app's Update button. */
    public class UpdateBridge {
        @JavascriptInterface
        public int getCurrentVersionCode() {
            return CURRENT_VERSION_CODE;
        }

        @JavascriptInterface
        public void checkUpdateNow(int manual) {
            checkUpdateNative(manual != 0);
        }

        @JavascriptInterface
        public void downloadApk(String url, String fileName) {
            try {
                updateDownloadName = (fileName == null || fileName.isEmpty())
                        ? "TrustedDeal-update.apk" : fileName;
                DownloadManager dm = (DownloadManager) getSystemService(DOWNLOAD_SERVICE);
                DownloadManager.Request req = new DownloadManager.Request(Uri.parse(url));
                req.setAllowedNetworkTypes(DownloadManager.Request.NETWORK_WIFI
                        | DownloadManager.Request.NETWORK_MOBILE);
                req.setTitle("Trusted Deal update");
                req.setDescription("Downloading the latest Trusted Deal APK…");
                req.setNotificationVisibility(
                        DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED);
                req.setMimeType("application/vnd.android.package-archive");
                req.setDestinationInExternalPublicDir(
                        Environment.DIRECTORY_DOWNLOADS, updateDownloadName);
                updateDownloadId = dm.enqueue(req);
                jsStatus("Downloading update… please wait.");
            } catch (Exception e) {
                jsStatus("Download could not start. Please open the APK folder on Drive and download it there.");
            }
        }
    }

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        IntentFilter filter = new IntentFilter(DownloadManager.ACTION_DOWNLOAD_COMPLETE);
        if (Build.VERSION.SDK_INT >= 33) {
            registerReceiver(downloadReceiver, filter, Context.RECEIVER_NOT_EXPORTED);
        } else {
            registerReceiver(downloadReceiver, filter);
        }
        webView = new WebView(this);
        setContentView(webView);
        WebSettings s = webView.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setDatabaseEnabled(true);
        s.setAllowFileAccess(true);
        s.setAllowFileAccessFromFileURLs(true);
        s.setAllowUniversalAccessFromFileURLs(true);
        s.setMixedContentMode(WebSettings.MIXED_CONTENT_ALWAYS_ALLOW);
        s.setMediaPlaybackRequiresUserGesture(false);
        webView.addJavascriptInterface(new UpdateBridge(), "TrustedDealUpdate");
        /* v1.4.12: Choose File gallery fix — plain WebView never opens a
           picker for <input type=file>. onShowFileChooser opens the
           gallery/image picker directly and returns the chosen image. */
        webView.setWebChromeClient(new WebChromeClient() {
            @Override
            public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> filePathCallback, FileChooserParams fileChooserParams) {
                if (fileChooserCallback != null) fileChooserCallback.onReceiveValue(null);
                fileChooserCallback = filePathCallback;
                Intent intent = new Intent(Intent.ACTION_GET_CONTENT);
                intent.addCategory(Intent.CATEGORY_OPENABLE);
                intent.setType("image/*");
                try {
                    startActivityForResult(Intent.createChooser(intent, "Choose payment screenshot"), FILE_CHOOSER_REQUEST);
                } catch (Exception e) {
                    fileChooserCallback = null;
                    return false;
                }
                return true;
            }
        });
        webView.setWebViewClient(new WebViewClient() {
            @Override
            public void onReceivedError(WebView view, WebResourceRequest request, WebResourceError error) {
                String u = view.getUrl();
                if (request.isForMainFrame() && (u == null || !u.endsWith("offline.html"))) {
                    view.loadUrl("file:///android_asset/offline.html");
                }
            }

            @Override
            public void onPageFinished(WebView view, String url) {
                super.onPageFinished(view, url);
                // Run the update check once the bundled page is ready,
                // so the banner can be shown through JavaScript.
                if (!updateCheckDone && url != null && url.contains("index.html")) {
                    updateCheckDone = true;
                    checkUpdateNative(false);
                }
            }
        });
        webView.loadUrl("file:///android_asset/index.html");
    }

    @Override
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        super.onActivityResult(requestCode, resultCode, data);
        if (requestCode == FILE_CHOOSER_REQUEST && fileChooserCallback != null) {
            Uri[] results = WebChromeClient.FileChooserParams.parseResult(resultCode, data);
            fileChooserCallback.onReceiveValue(results);
            fileChooserCallback = null;
        }
    }

    @Override
    protected void onDestroy() {
        try {
            unregisterReceiver(downloadReceiver);
        } catch (Exception ignored) {
        }
        super.onDestroy();
    }

    @Override
    public void onBackPressed() {
        if (webView.canGoBack()) webView.goBack();
        else super.onBackPressed();
    }
}
