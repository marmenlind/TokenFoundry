package com.lindstruct.foundry.designsystem

import androidx.compose.ui.graphics.Color
import com.lindstruct.foundry.model.AppRecovery
import com.lindstruct.foundry.model.wireJson
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertTrue

class BrandTest {
    @Test
    fun lightAndDarkSchemesUseTheRepositoryDefaultBrand() {
        assertEquals(Color(0xFF3F627D), brandColorScheme(false).primary)
        assertEquals(Color(0xFFA7CBE9), brandColorScheme(true).primary)
    }

    @Test
    fun removedContrastPreferencesDoNotAffectSavedProjectsOrTheTheme() {
        val saved = wireJson.decodeFromString<AppRecovery>("""{"dark":true,"contrast":true,"contrastLevel":"high"}""")
        assertTrue(saved.dark)
        assertEquals(Color(0xFFA7CBE9), brandColorScheme(saved.dark).primary)
    }
}
