package ai.sunnypilot.webhud

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.util.Log
import kotlin.concurrent.thread

/**
 * Updates handed over by another app on the head unit (for example one fed by a phone app): that app downloads the
 * latest release of [AppUpdater.REPO] itself, over its own connection, and asks this app to install it. Two
 * broadcasts in, to this package, each answered with a broadcast to the asker's `reply_package`:
 *
 *   <applicationId>.action.UPDATE_INFO {reply_package, request_id?}
 *     → .action.UPDATE_INFO_REPLY {build (versionCode), version (versionName), channel "stable", repo (owner/name),
 *       asset "*.apk" (the release's first .apk), manifest_url (GitHub's latest-release API), enabled, request_id}.
 *       No network.
 *   <applicationId>.action.INSTALL {apk_path, sha256, reply_package, request_id}
 *     → .action.UPDATE_RESULT {status, reason?, request_id, installed_build?}: "started", "not_now" (another
 *       install is running) or "failed" at once; then "done" (with the new versionCode, sent after the
 *       restart) or "failed".
 *
 * The repository is also the manifest's `update_repo` meta-data, so the asker can read it without asking. Nothing
 * here trusts the asker: the APK is copied into this app's own storage and installed only after the same checks as
 * the Software sheet's updates (this app's package, signed with this app's key, not an older build; [AppUpdater]).
 */
class UpdateReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        // both go into the install's shell script (the "done" broadcast): nothing but a package name and a plain id
        val reply = intent.getStringExtra("reply_package")?.takeIf { validPackage(it) } ?: return
        val id = intent.getStringExtra("request_id")
        if (id != null && !validRequestId(id)) return
        val r = AppUpdater.Reply(reply, id)
        when (intent.action) {
            action(context, INFO) -> info(context, r)
            action(context, INSTALL) -> {
                val path = intent.getStringExtra("apk_path")
                val sha256 = intent.getStringExtra("sha256")?.lowercase()
                if (path == null || sha256 == null) return r.send(context, AppUpdater.FAILED, "apk_path and sha256 are needed", null)
                // the install copies and hashes the APK: off the main thread, the answer as soon as it's known
                val pending = goAsync()
                thread(name = "webhud-update-handover", isDaemon = true) {
                    try {
                        val first = Link.get(context.applicationContext).updater.installHandedOver(path, sha256, r)
                        Log.i(TAG, "update handed over by $reply: ${first.status}" + (first.reason?.let { " ($it)" } ?: ""))
                        if (first.status != AppUpdater.STARTED) r.send(context, first.status, first.reason, null)
                    } finally {
                        pending.finish()
                    }
                }
            }
        }
    }

    private fun info(c: Context, r: AppUpdater.Reply) {
        val me = c.packageManager.getPackageInfo(c.packageName, 0)
        Log.i(TAG, "update info asked by ${r.pkg}")
        @Suppress("DEPRECATION")
        val build = if (android.os.Build.VERSION.SDK_INT >= 28) me.longVersionCode else me.versionCode.toLong()
        c.sendBroadcast(Intent(action(c, INFO_REPLY)).setPackage(r.pkg)
            .addFlags(Intent.FLAG_INCLUDE_STOPPED_PACKAGES)
            .putExtra("build", build).putExtra("version", me.versionName)
            .putExtra("channel", "stable").putExtra("repo", AppUpdater.REPO).putExtra("asset", "*.apk")
            .putExtra("manifest_url", "https://api.github.com/repos/${AppUpdater.REPO}/releases/latest")
            .putExtra("enabled", true).putExtra("request_id", r.requestId))
    }

    companion object {
        private const val TAG = "WebHud"
        const val INFO = "UPDATE_INFO"
        const val INFO_REPLY = "UPDATE_INFO_REPLY"
        const val INSTALL = "INSTALL"
        const val RESULT = "UPDATE_RESULT"
        private val PACKAGE_NAME = Regex("[A-Za-z][A-Za-z0-9_]*(\\.[A-Za-z][A-Za-z0-9_]*)+")
        /** Ids go into the install's shell script: letters, digits and - . _ only. */
        private val REQUEST_ID = Regex("[A-Za-z0-9._-]{1,64}")

        /** `<applicationId>.action.<name>`: the manifest's intent filter uses the same. */
        fun action(c: Context, name: String) = "${c.packageName}.action.$name"

        fun validRequestId(id: String) = REQUEST_ID.matches(id)
        fun validPackage(pkg: String) = PACKAGE_NAME.matches(pkg)
    }
}
