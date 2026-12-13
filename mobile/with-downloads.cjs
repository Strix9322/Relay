const { withDangerousMod, withMainApplication } = require('@expo/config-plugins');
const fs = require('node:fs');
const path = require('node:path');

const KOTLIN_MODULE = `package app.relay.workspace.mobile

import android.content.ContentValues
import android.os.Build
import android.os.Environment
import android.provider.MediaStore
import android.webkit.MimeTypeMap
import com.facebook.react.ReactPackage
import com.facebook.react.bridge.NativeModule
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import com.facebook.react.uimanager.ViewManager
import java.io.File
import java.io.FileInputStream
import java.io.FileOutputStream

class RelayDownloadsModule(private val ctx: ReactApplicationContext) : ReactContextBaseJavaModule(ctx) {
  override fun getName(): String = "RelayDownloads"

  @ReactMethod
  fun saveToDownloads(uriString: String, displayName: String, promise: Promise) {
    try {
      val cleanPath = uriString.removePrefix("file://")
      val source = File(cleanPath)
      if (!source.exists()) {
        promise.reject("ENOENT", "Downloaded file not found")
        return
      }
      val ext = displayName.substringAfterLast('.', "").lowercase()
      val mime = MimeTypeMap.getSingleton().getMimeTypeFromExtension(ext) ?: "application/octet-stream"

      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
        val values = ContentValues().apply {
          put(MediaStore.Downloads.DISPLAY_NAME, displayName)
          put(MediaStore.Downloads.MIME_TYPE, mime)
          put(MediaStore.Downloads.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS)
          put(MediaStore.Downloads.IS_PENDING, 1)
        }
        val resolver = ctx.contentResolver
        val itemUri = resolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values)
          ?: throw IllegalStateException("Could not create download entry")
        resolver.openOutputStream(itemUri)?.use { out ->
          FileInputStream(source).use { inp -> inp.copyTo(out) }
        } ?: throw IllegalStateException("Could not open download stream")
        values.clear()
        values.put(MediaStore.Downloads.IS_PENDING, 0)
        resolver.update(itemUri, values, null, null)
        promise.resolve(itemUri.toString())
      } else {
        val dir = Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS)
        if (!dir.exists()) dir.mkdirs()
        val dest = File(dir, displayName)
        FileInputStream(source).use { inp -> FileOutputStream(dest).use { out -> inp.copyTo(out) } }
        promise.resolve(dest.absolutePath)
      }
    } catch (e: Exception) {
      promise.reject("SAVE_FAILED", e.message ?: "Failed to save file", e)
    }
  }
}

class RelayDownloadsPackage : ReactPackage {
  override fun createNativeModules(reactContext: ReactApplicationContext): List<NativeModule> =
    listOf(RelayDownloadsModule(reactContext))

  override fun createViewManagers(reactContext: ReactApplicationContext): List<ViewManager<*, *>> =
    emptyList()
}
`;

module.exports = function withDownloads(config) {
  config = withDangerousMod(config, [
    'android',
    async (mod) => {
      const target = path.join(
        mod.modRequest.platformProjectRoot,
        'app/src/main/java/app/relay/workspace/mobile/RelayDownloadsModule.kt',
      );
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.writeFileSync(target, KOTLIN_MODULE, 'utf8');
      return mod;
    },
  ]);

  config = withMainApplication(config, (mod) => {
    const contents = mod.modResults.contents;
    if (!contents.includes('RelayDownloadsPackage()')) {
      mod.modResults.contents = contents.replace(
        'PackageList(this).packages.apply {',
        'PackageList(this).packages.apply {\n              add(RelayDownloadsPackage())',
      );
    }
    return mod;
  });

  return config;
};
