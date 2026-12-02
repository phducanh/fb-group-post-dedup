package vn.daugia.tracker

import java.io.File
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

class PrefsStoreTest {
    @get:Rule
    val folder = TemporaryFolder()

    private fun newPrefs(): Pair<PrefsStore, StorageStore> {
        val storage = StorageStore(File(folder.root, "data.json"), { _, _ -> {} })
        return PrefsStore(storage) to storage
    }

    @Test
    fun `defaults run in background on and sweep window off`() {
        val (prefs, _) = newPrefs()
        assertTrue(prefs.runInBackground())
        assertFalse(prefs.showSweepWindow())
    }

    @Test
    fun `set persists one option without touching the other`() {
        val (prefs, storage) = newPrefs()
        prefs.set(PrefsStore.SHOW_SWEEP_WINDOW, true)
        prefs.set(PrefsStore.RUN_IN_BACKGROUND, false)
        assertTrue(prefs.showSweepWindow())
        assertFalse(prefs.runInBackground())
        assertEquals(2, storage.get("local", PrefsStore.KEY).getJSONObject(PrefsStore.KEY).length())
    }

    @Test(expected = IllegalArgumentException::class)
    fun `unknown option is rejected`() {
        newPrefs().first.set("openAtLogin", true)
    }
}
