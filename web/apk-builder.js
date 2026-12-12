/* Pocket Developer Lab — Real Android APK & AAB Builder (Gradle + GitHub Actions) */
(() => {
  'use strict';

  const HISTORY_KEY = 'pdl.apk.history.v1';

  function getHistory() {
    try {
      const list = JSON.parse(localStorage.getItem(HISTORY_KEY) || '[]');
      return Array.isArray(list) ? list : [];
    } catch { return []; }
  }

  function addHistory(entry) {
    const list = getHistory();
    list.unshift({ id: 'bld_' + Date.now().toString(36), at: Date.now(), ...entry });
    if (list.length > 30) list.length = 30;
    try { localStorage.setItem(HISTORY_KEY, JSON.stringify(list)); } catch { /* ignore */ }
  }

  function sanitizePackageId(raw, fallbackName = 'myapp') {
    const cleaned = String(raw || '').trim().toLowerCase().replace(/[^a-z0-9_.]/g, '');
    if (/^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)+$/.test(cleaned)) return cleaned;
    const slug = String(fallbackName || 'myapp').toLowerCase().replace(/[^a-z0-9]/g, '') || 'myapp';
    return `com.pocketdevlab.user.${slug.slice(0, 20)}`;
  }

  function xmlEscape(s) {
    return String(s || '').replace(/[<>&"']/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;', "'": '&apos;' }[c]));
  }

  function generateAndroidGradleBundle(projectFiles, config) {
    const appName = config.appName || 'My Pocket App';
    const pkg = sanitizePackageId(config.applicationId, appName);
    const versionName = config.versionName || '1.0.0';
    const versionCode = Math.max(1, parseInt(config.versionCode || '1', 10) || 1);
    const bgColor = /^#[0-9a-fA-F]{6}$/.test(config.bgColor || '') ? config.bgColor : '#070b10';
    const orientation = ['portrait', 'landscape'].includes(config.orientation) ? config.orientation : 'unspecified';
    const buildFormat = config.buildFormat || 'debug+release';

    const files = {};
    const hasNativeGradle = projectFiles.some((f) => f.path === 'android/app/build.gradle' || f.path === 'app/build.gradle');

    if (hasNativeGradle) {
      for (const f of projectFiles) {
        if (f.isDir) continue;
        files[f.path] = f.encoding === 'base64'
          ? { encoding: 'base64', content: f.content }
          : { encoding: 'utf8', content: f.content };
      }
    } else {
      const pkgPath = pkg.replace(/\./g, '/');

      files['android/settings.gradle'] = {
        encoding: 'utf8',
        content: `pluginManagement {\n    repositories {\n        google()\n        mavenCentral()\n        gradlePluginPortal()\n    }\n}\ndependencyResolutionManagement {\n    repositoriesMode.set(RepositoriesMode.FAIL_ON_PROJECT_REPOS)\n    repositories {\n        google()\n        mavenCentral()\n    }\n}\nrootProject.name = '${appName.replace(/'/g, '')}'\ninclude ':app'\n`
      };

      files['android/build.gradle'] = {
        encoding: 'utf8',
        content: `plugins {\n    id 'com.android.application' version '8.5.2' apply false\n}\n`
      };

      files['android/gradle.properties'] = {
        encoding: 'utf8',
        content: `org.gradle.jvmargs=-Xmx2048m -Dfile.encoding=UTF-8\nandroid.useAndroidX=false\nandroid.nonTransitiveRClass=true\n`
      };

      files['android/app/build.gradle'] = {
        encoding: 'utf8',
        content: `plugins {
    id 'com.android.application'
}

def keystorePath = System.getenv('PDL_KEYSTORE_FILE')
def hasSigning = keystorePath != null && !keystorePath.trim().isEmpty() && file(keystorePath).exists()

android {
    namespace '${pkg}'
    compileSdk 34

    defaultConfig {
        applicationId '${pkg}'
        minSdk 24
        targetSdk 34
        versionCode ${versionCode}
        versionName '${versionName}'
    }

    signingConfigs {
        if (hasSigning) {
            release {
                storeFile file(keystorePath)
                storePassword System.getenv('PDL_KEYSTORE_PASSWORD')
                keyAlias System.getenv('PDL_KEYSTORE_ALIAS')
                keyPassword System.getenv('PDL_KEYSTORE_PASSWORD')
            }
        }
    }

    buildTypes {
        debug {
            applicationIdSuffix '.debug'
            versionNameSuffix '-debug'
        }
        release {
            minifyEnabled false
            if (hasSigning) signingConfig signingConfigs.release
        }
    }

    compileOptions {
        sourceCompatibility JavaVersion.VERSION_17
        targetCompatibility JavaVersion.VERSION_17
    }

    lint {
        abortOnError false
        checkReleaseBuilds false
    }
}
`
      };

      files['android/app/src/main/AndroidManifest.xml'] = {
        encoding: 'utf8',
        content: `<?xml version="1.0" encoding="utf-8"?>
<manifest xmlns:android="http://schemas.android.com/apk/res/android">
    <uses-permission android:name="android.permission.INTERNET" />
    <uses-permission android:name="android.permission.ACCESS_NETWORK_STATE" />
    <application
        android:allowBackup="true"
        android:label="@string/app_name"
        android:supportsRtl="true"
        android:theme="@style/AppTheme"
        android:usesCleartextTraffic="false"
        android:hardwareAccelerated="true">
        <activity
            android:name=".MainActivity"
            android:exported="true"
            android:screenOrientation="${orientation}"
            android:configChanges="orientation|screenSize|keyboardHidden|uiMode"
            android:windowSoftInputMode="adjustResize">
            <intent-filter>
                <action android:name="android.intent.action.MAIN" />
                <category android:name="android.intent.category.LAUNCHER" />
            </intent-filter>
        </activity>
    </application>
</manifest>
`
      };

      files['android/app/src/main/res/values/strings.xml'] = {
        encoding: 'utf8',
        content: `<?xml version="1.0" encoding="utf-8"?>\n<resources>\n    <string name="app_name">${xmlEscape(appName)}</string>\n</resources>\n`
      };

      files['android/app/src/main/res/values/styles.xml'] = {
        encoding: 'utf8',
        content: `<?xml version="1.0" encoding="utf-8"?>
<resources>
    <style name="AppTheme" parent="android:Theme.DeviceDefault.NoActionBar">
        <item name="android:windowBackground">@color/app_bg</item>
        <item name="android:statusBarColor">@color/app_bg</item>
        <item name="android:navigationBarColor">@color/app_bg</item>
    </style>
</resources>
`
      };

      files['android/app/src/main/res/values/colors.xml'] = {
        encoding: 'utf8',
        content: `<?xml version="1.0" encoding="utf-8"?>\n<resources>\n    <color name="app_bg">${bgColor}</color>\n</resources>\n`
      };

      files[`android/app/src/main/java/${pkgPath}/MainActivity.java`] = {
        encoding: 'utf8',
        content: `package ${pkg};

import android.app.Activity;
import android.content.Intent;
import android.graphics.Color;
import android.net.Uri;
import android.os.Bundle;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import java.io.IOException;
import java.io.InputStream;
import java.util.HashMap;
import java.util.Locale;
import java.util.Map;

public class MainActivity extends Activity {
    private static final String HOST = "app.local";
    private WebView webView;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        getWindow().setStatusBarColor(Color.parseColor("${bgColor}"));
        getWindow().setNavigationBarColor(Color.parseColor("${bgColor}"));
        webView = new WebView(this);
        webView.setBackgroundColor(Color.parseColor("${bgColor}"));
        WebSettings s = webView.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setDatabaseEnabled(true);
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(false);
        webView.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest req) {
                Uri u = req.getUrl();
                if (u != null && HOST.equals(u.getHost())) return false;
                if (u != null && ("http".equals(u.getScheme()) || "https".equals(u.getScheme()))) {
                    startActivity(new Intent(Intent.ACTION_VIEW, u));
                    return true;
                }
                return true;
            }
            @Override
            public WebResourceResponse shouldInterceptRequest(WebView v, WebResourceRequest req) {
                Uri u = req.getUrl();
                if (u == null || !HOST.equals(u.getHost())) return null;
                String p = u.getPath();
                if (p == null || p.isEmpty() || "/".equals(p)) p = "/index.html";
                while (p.startsWith("/")) p = p.substring(1);
                if (p.contains("..")) return null;
                try {
                    InputStream is = getAssets().open("www/" + p);
                    Map<String, String> h = new HashMap<>();
                    h.put("Access-Control-Allow-Origin", "*");
                    return new WebResourceResponse(mime(p), "UTF-8", 200, "OK", h, is);
                } catch (IOException e) {
                    return null;
                }
            }
        });
        setContentView(webView);
        webView.loadUrl("https://" + HOST + "/index.html");
    }

    @Override
    public void onBackPressed() {
        if (webView != null && webView.canGoBack()) { webView.goBack(); return; }
        super.onBackPressed();
    }

    private String mime(String p) {
        String l = p.toLowerCase(Locale.US);
        if (l.endsWith(".html")) return "text/html";
        if (l.endsWith(".css")) return "text/css";
        if (l.endsWith(".js")) return "application/javascript";
        if (l.endsWith(".json")) return "application/json";
        if (l.endsWith(".svg")) return "image/svg+xml";
        if (l.endsWith(".png")) return "image/png";
        if (l.endsWith(".jpg") || l.endsWith(".jpeg")) return "image/jpeg";
        return "application/octet-stream";
    }
}
`
      };

      // Copy user web files into android/app/src/main/assets/www/
      for (const f of projectFiles) {
        if (f.isDir) continue;
        files[`android/app/src/main/assets/www/${f.path}`] = f.encoding === 'base64'
          ? { encoding: 'base64', content: f.content }
          : { encoding: 'utf8', content: f.content };
      }
    }

    const workDir = files['app/build.gradle'] && !files['android/app/build.gradle'] ? '.' : 'android';
    const wantAab = buildFormat === 'aab' || buildFormat === 'all';
    const wantRelease = buildFormat.includes('release') || buildFormat === 'all';

    files['.github/workflows/pdl-build-apk.yml'] = {
      encoding: 'utf8',
      content: `name: Build Android APK
on:
  push:
    branches: [main]
  workflow_dispatch:

permissions:
  contents: write

jobs:
  build:
    runs-on: ubuntu-latest
    timeout-minutes: 30
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-java@v4
        with:
          distribution: temurin
          java-version: '17'
      - uses: gradle/actions/setup-gradle@v4
        with:
          gradle-version: '8.7'
      - name: Build Debug APK
        working-directory: ${workDir}
        run: gradle --no-daemon --stacktrace assembleDebug
${wantRelease ? `      - name: Decode signing key (optional)
        id: sign
        env:
          KEYSTORE_B64: \${{ secrets.PDL_KEYSTORE_BASE64 }}
        run: |
          if [ -n "$KEYSTORE_B64" ]; then
            printf '%s' "$KEYSTORE_B64" | base64 -d > "${workDir}/release.keystore"
            echo "enabled=true" >> "$GITHUB_OUTPUT"
          else
            echo "enabled=false" >> "$GITHUB_OUTPUT"
          fi
      - name: Build Release APK
        working-directory: ${workDir}
        env:
          PDL_KEYSTORE_FILE: \${{ steps.sign.outputs.enabled == 'true' && format('{0}/${workDir}/release.keystore', github.workspace) || '' }}
          PDL_KEYSTORE_PASSWORD: \${{ secrets.PDL_KEYSTORE_PASSWORD }}
          PDL_KEY_ALIAS: \${{ secrets.PDL_KEY_ALIAS }}
          PDL_KEY_PASSWORD: \${{ secrets.PDL_KEY_PASSWORD }}
        run: gradle --no-daemon --stacktrace assembleRelease` : ''}
${wantAab ? `      - name: Build App Bundle (AAB)
        working-directory: ${workDir}
        run: gradle --no-daemon --stacktrace bundleRelease` : ''}
      - name: Collect outputs
        run: |
          mkdir -p dist
          find ${workDir}/app/build/outputs -type f \\( -name "*.apk" -o -name "*.aab" \\) -exec cp {} dist/ \\;
          ls -lh dist
      - uses: actions/upload-artifact@v4
        with:
          name: app-build-\${{ github.run_number }}
          path: dist/*
      - name: Publish Release
        env:
          GH_TOKEN: \${{ secrets.GITHUB_TOKEN }}
        run: |
          if ! gh release view apk-latest >/dev/null 2>&1; then
            gh release create apk-latest --title "${appName.replace(/"/g, '')} — APK" --notes "Built with Pocket Developer Lab + Gradle 8.7"
          fi
          gh release upload apk-latest dist/* --clobber
`
    };

    return files;
  }

  async function buildOnGitHubActions({ projectId, owner, repo, branch = 'main', config }) {
    const token = await window.PDLGitHub.getToken();
    if (!token) throw new Error('Connect GitHub first.');
    const projectFiles = (await window.PDLVault.listProjectFiles(projectId)).filter((f) => !f.isDir);
    if (!projectFiles.length) throw new Error('Project has no files to package.');

    const bundle = generateAndroidGradleBundle(projectFiles, config);

    // Ensure repo exists or create it
    try {
      await window.PDLGitHub.ghRequest(`/repos/${owner}/${repo}`);
    } catch (err) {
      if (err.status === 404) {
        await window.PDLGitHub.createRepo({
          name: repo,
          description: `${config.appName || repo} — Android APK built by Pocket Developer Lab`,
          isPrivate: false,
          autoInit: true
        });
      } else {
        throw err;
      }
    }

    // Bootstrap branch if empty, then push full Android Gradle project
    let parentSha = null;
    let baseTreeSha = null;
    try {
      const ref = await window.PDLGitHub.ghRequest(`/repos/${owner}/${repo}/git/ref/heads/${encodeURIComponent(branch)}`);
      parentSha = ref.object.sha;
      const c = await window.PDLGitHub.ghRequest(`/repos/${owner}/${repo}/git/commits/${parentSha}`);
      baseTreeSha = c.tree.sha;
    } catch {
      const firstPath = Object.keys(bundle)[0];
      const first = bundle[firstPath];
      const b64 = first.encoding === 'base64' ? first.content : window.PDLVault.bytesToBase64(new TextEncoder().encode(first.content));
      const put = await window.PDLGitHub.ghRequest(`/repos/${owner}/${repo}/contents/${firstPath}`, {
        method: 'PUT',
        body: { message: 'Bootstrap Android Gradle project', content: b64, branch }
      });
      parentSha = put.commit.sha;
      const c = await window.PDLGitHub.ghRequest(`/repos/${owner}/${repo}/git/commits/${parentSha}`);
      baseTreeSha = c.tree.sha;
    }

    const treeEntries = [];
    for (const [path, file] of Object.entries(bundle)) {
      const b64 = file.encoding === 'base64' ? file.content : window.PDLVault.bytesToBase64(new TextEncoder().encode(file.content));
      const blob = await window.PDLGitHub.ghRequest(`/repos/${owner}/${repo}/git/blobs`, {
        method: 'POST',
        body: { content: b64, encoding: 'base64' }
      });
      treeEntries.push({ path, mode: '100644', type: 'blob', sha: blob.sha });
    }

    const tree = await window.PDLGitHub.ghRequest(`/repos/${owner}/${repo}/git/trees`, {
      method: 'POST',
      body: { base_tree: baseTreeSha, tree: treeEntries }
    });
    const commit = await window.PDLGitHub.ghRequest(`/repos/${owner}/${repo}/git/commits`, {
      method: 'POST',
      body: { message: `Build APK: ${config.appName} v${config.versionName}`, tree: tree.sha, parents: [parentSha] }
    });
    await window.PDLGitHub.ghRequest(`/repos/${owner}/${repo}/git/refs/heads/${encodeURIComponent(branch)}`, {
      method: 'PATCH',
      body: { sha: commit.sha, force: false }
    });

    addHistory({
      projectId,
      owner,
      repo,
      branch,
      appName: config.appName,
      packageId: sanitizePackageId(config.applicationId, config.appName),
      versionName: config.versionName,
      commitSha: commit.sha,
      actionsUrl: `https://github.com/${owner}/${repo}/actions`,
      releaseUrl: `https://github.com/${owner}/${repo}/releases/tag/apk-latest`
    });
    window.PDLVault.logAudit('apk.cloud_build_triggered', { owner, repo, packageId: config.applicationId });

    return {
      owner,
      repo,
      branch,
      commitSha: commit.sha,
      actionsUrl: `https://github.com/${owner}/${repo}/actions`,
      releaseUrl: `https://github.com/${owner}/${repo}/releases/tag/apk-latest`
    };
  }

  async function exportGradleZip(projectId, config) {
    if (!window.PDL_EDITOR || !window.PDL_EDITOR.fflate) throw new Error('ZIP library not loaded');
    const projectFiles = (await window.PDLVault.listProjectFiles(projectId)).filter((f) => !f.isDir);
    const bundle = generateAndroidGradleBundle(projectFiles, config);
    const map = {};
    for (const [path, file] of Object.entries(bundle)) {
      map[path] = file.encoding === 'base64'
        ? window.PDLVault.base64ToBytes(file.content)
        : window.PDL_EDITOR.fflate.strToU8(file.content);
    }
    const zipped = window.PDL_EDITOR.fflate.zipSync(map, { level: 6 });
    const slug = (config.appName || 'android-app').toLowerCase().replace(/[^a-z0-9-_]+/g, '-');
    window.PDLVault.downloadBytes(`${slug}-android-gradle.zip`, 'application/zip', zipped);
    window.PDLVault.logAudit('apk.export_gradle_zip', { projectId, files: Object.keys(map).length });
    return zipped.length;
  }

  window.PDLApkBuilder = {
    getHistory,
    sanitizePackageId,
    generateAndroidGradleBundle,
    buildOnGitHubActions,
    exportGradleZip
  };
})();
