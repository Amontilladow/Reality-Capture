package com.orbit360.app.i18n

import android.app.LocaleManager
import android.content.Context
import android.content.res.Configuration
import android.os.Build
import android.os.LocaleList
import java.util.Locale

/**
 * In-app language choice. Android 13+ has a system per-app language (also shown in system
 * settings); older versions store the choice and wrap the activity context with it.
 */
object AppLanguage {
    /** Tag to the language's own name, so it can be found whatever the current language is. */
    val supported = listOf(
        "en" to "English",
        "ar" to "العربية",
        "hi" to "हिन्दी",
        "ml" to "മലയാളം",
        "bs" to "Bosanski",
    )

    private const val PREFS = "orbit360-language"
    private const val KEY = "tag"

    /** Chosen tag, or "" to follow the system. */
    fun current(context: Context): String =
        if (Build.VERSION.SDK_INT >= 33) {
            val list = context.getSystemService(LocaleManager::class.java).applicationLocales
            if (list.isEmpty) "" else list[0].language
        } else {
            context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getString(KEY, "").orEmpty()
        }

    /** Applies the choice. Returns true when the caller has to recreate the activity itself. */
    fun set(context: Context, tag: String): Boolean =
        if (Build.VERSION.SDK_INT >= 33) {
            context.getSystemService(LocaleManager::class.java).applicationLocales =
                if (tag.isEmpty()) LocaleList.getEmptyLocaleList() else LocaleList.forLanguageTags(tag)
            false
        } else {
            context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().putString(KEY, tag).apply()
            true
        }

    fun wrap(base: Context): Context {
        if (Build.VERSION.SDK_INT >= 33) return base
        val tag = current(base)
        if (tag.isEmpty()) return base
        val config = Configuration(base.resources.configuration)
        val locale = Locale.forLanguageTag(tag)
        config.setLocales(LocaleList(locale))
        config.setLayoutDirection(locale)
        return base.createConfigurationContext(config)
    }
}
