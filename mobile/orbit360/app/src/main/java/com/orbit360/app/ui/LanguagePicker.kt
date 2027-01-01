package com.orbit360.app.ui

import android.app.Activity
import android.content.Context
import android.content.ContextWrapper
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.height
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import com.orbit360.app.R
import com.orbit360.app.i18n.AppLanguage

private tailrec fun Context.activity(): Activity? = when (this) {
    is Activity -> this
    is ContextWrapper -> baseContext.activity()
    else -> null
}

@Composable
fun LanguagePicker() {
    val context = LocalContext.current
    val system = stringResource(R.string.language_system)
    Spacer(Modifier.height(14.dp))
    ChoiceRow(
        stringResource(R.string.language),
        listOf("") + AppLanguage.supported.map { it.first },
        AppLanguage.current(context),
        { tag -> AppLanguage.supported.firstOrNull { it.first == tag }?.second ?: system },
    ) { tag ->
        if (AppLanguage.set(context, tag)) context.activity()?.recreate()
    }
}
