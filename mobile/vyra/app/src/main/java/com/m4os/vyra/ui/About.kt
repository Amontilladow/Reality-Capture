package com.m4os.vyra.ui

import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.m4os.vyra.BuildConfig
import com.m4os.vyra.R

/** Version, attribution and the licence text that the MIT licence requires to ship with copies. */
@Composable
fun About() {
    val context = LocalContext.current
    var licence by remember { mutableStateOf<String?>(null) }
    Column {
        BrandLockup()
        Spacer(Modifier.height(12.dp))
        Text("${stringResource(R.string.app_name)} ${BuildConfig.VERSION_NAME}", fontWeight = FontWeight.Bold)
        Text(stringResource(R.string.about_body), color = Palette.TextDim, fontSize = 13.sp)
        Spacer(Modifier.height(8.dp))
        Text(stringResource(R.string.about_credit), color = Palette.TextDim, fontSize = 13.sp)
        Spacer(Modifier.height(12.dp))
        OutlineButton(stringResource(R.string.licences), null) {
            licence = context.resources.openRawResource(R.raw.license).bufferedReader().use { it.readText() }
        }
    }
    licence?.let { text ->
        AlertDialog(
            onDismissRequest = { licence = null },
            confirmButton = { TextButton(onClick = { licence = null }) { Text(stringResource(R.string.ok), color = Palette.Teal) } },
            title = { Text(stringResource(R.string.licences)) },
            text = { Text(text, fontSize = 12.sp, modifier = Modifier.verticalScroll(rememberScrollState())) },
            containerColor = Palette.PanelHigh,
        )
    }
}
