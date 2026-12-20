package com.bilingo.radio

import org.junit.Assert.*
import org.junit.Test

class InstallSourceTest {
    @Test fun onlyTheMemoLinkOfSolumemoGivesAVideo() {
        assertEquals("dQw4w9Wg-_Q", InstallSource.videoId("utm_source=solumemo&utm_medium=memo&yt=dQw4w9Wg-_Q"))
        listOf(
            null, "", "utm_source=google-play&utm_medium=organic", "utm_source=(not%20set)&utm_medium=(not%20set)",
            "utm_source=solumemo&utm_medium=more", "utm_source=solumemo&utm_medium=memo", "utm_source=solumemo&utm_medium=memo&yt=abc",
            "utm_source=solumemo&utm_medium=memo&yt=dQw4w9WgXcQ');", "utm_source=other&utm_medium=memo&yt=dQw4w9WgXcQ", "yt=dQw4w9WgXcQ",
        ).forEach { assertNull(it, InstallSource.videoId(it)) }
    }

    @Test fun updatesAndOldInstallsAreLeftAlone() {
        val t = 1_700_000_000_000L; val hour = 3_600_000L
        assertTrue(InstallSource.isFreshInstall(t, t, t + hour))
        assertFalse("update", InstallSource.isFreshInstall(t, t + 1, t + hour))
        assertFalse("too late", InstallSource.isFreshInstall(t, t, t + 25 * hour))
        assertFalse("clock set back", InstallSource.isFreshInstall(t, t, t - hour))
    }
}
