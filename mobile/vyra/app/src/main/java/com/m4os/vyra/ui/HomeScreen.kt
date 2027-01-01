package com.m4os.vyra.ui

import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.res.vectorResource
import androidx.compose.ui.res.stringResource
import com.m4os.vyra.R
import android.graphics.Bitmap
import android.net.Uri
import java.text.DateFormat
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.PickVisualMediaRequest
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Close
import androidx.compose.material.icons.outlined.PhotoLibrary
import androidx.compose.material.icons.outlined.Settings
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.m4os.vyra.data.Settings
import com.m4os.vyra.export.PanoItem
import com.m4os.vyra.export.PanoStore
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import java.util.Date
import java.util.Locale

@Composable
fun HomeScreen(
    settings: Settings,
    refreshKey: Int,
    onCapture: () -> Unit,
    onOpen: (Uri, Boolean) -> Unit,
    picking: Boolean = false,
    onCancel: () -> Unit = {},
) {
    val context = LocalContext.current
    var items by remember { mutableStateOf<List<PanoItem>?>(null) }
    var showSettings by remember { mutableStateOf(false) }
    LaunchedEffect(refreshKey) {
        items = withContext(Dispatchers.IO) { PanoStore.list(context) }
    }
    val picker = rememberLauncherForActivityResult(ActivityResultContracts.PickVisualMedia()) { uri ->
        if (uri != null) onOpen(uri, false)
    }

    LazyColumn(
        Modifier.fillMaxSize().background(ScreenBrush),
        contentPadding = androidx.compose.foundation.layout.PaddingValues(horizontal = 16.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        item {
            Box(Modifier.statusBarsPadding().padding(top = 8.dp)) {
                BrandHero()
                val corner = Modifier.align(Alignment.TopStart)
                if (picking) {
                    RoundButton(Icons.Outlined.Close, stringResource(R.string.cancel), corner, background = Color.Transparent) { onCancel() }
                } else {
                    RoundButton(Icons.Outlined.Settings, stringResource(R.string.settings), corner, background = Color.Transparent) { showSettings = true }
                }
            }
        }
        item {
            Column(Modifier.padding(top = 12.dp, bottom = 8.dp)) {
                if (picking) {
                    Text(stringResource(R.string.pick_hint), color = Palette.TextDim, fontSize = 14.sp)
                    Spacer(Modifier.height(12.dp))
                }
                PrimaryButton(stringResource(R.string.new_panorama), ImageVector.vectorResource(R.drawable.brand_glyph), Modifier.fillMaxWidth()) { onCapture() }
                if (!picking) {
                    Spacer(Modifier.height(10.dp))
                    OutlineButton(stringResource(R.string.open_360), Icons.Outlined.PhotoLibrary, Modifier.fillMaxWidth()) {
                        picker.launch(PickVisualMediaRequest(ActivityResultContracts.PickVisualMedia.ImageOnly))
                    }
                }
            }
        }
        item {
            Text(stringResource(R.string.your_panoramas), fontSize = 13.sp, fontWeight = FontWeight.SemiBold, color = Palette.TextDim, modifier = Modifier.padding(top = 8.dp, start = 4.dp))
        }
        val list = items
        if (list != null && list.isEmpty()) {
            item {
                Text(
                    stringResource(R.string.no_panoramas),
                    color = Palette.TextDim, fontSize = 14.sp,
                )
            }
        }
        if (list != null) {
            items(list, key = { it.uri.toString() }) { p -> PanoCard(p) { onOpen(p.uri, true) } }
        }
        item { BrandTagline(Modifier.padding(top = 28.dp)) }
        item { Spacer(Modifier.navigationBarsPadding().height(24.dp)) }
    }

    if (showSettings) {
        SettingsSheet(settings, null, 4096, object : SettingsEffects {}) { showSettings = false }
    }
}

@Composable
private fun PanoCard(item: PanoItem, onClick: () -> Unit) {
    val context = LocalContext.current
    val thumb by produceState<Bitmap?>(null, item.uri) {
        value = withContext(Dispatchers.IO) { PanoStore.thumbnail(context, item.uri, 960) }
    }
    Column(
        Modifier
            .fillMaxWidth()
            .pressable(item.name) { onClick() }
            .clip(RoundedCornerShape(18.dp))
            .background(Palette.PanelHigh),
    ) {
        Box(Modifier.fillMaxWidth().aspectRatio(2f).background(Palette.PanelHigh)) {
            thumb?.let {
                Image(it.asImageBitmap(), null, Modifier.fillMaxSize(), contentScale = ContentScale.Crop)
            } ?: Icon(Icons.Outlined.PhotoLibrary, null, Modifier.align(Alignment.Center), tint = Palette.TextFaint)
        }
        Row(Modifier.padding(horizontal = 14.dp, vertical = 10.dp), verticalAlignment = Alignment.CenterVertically) {
            Text(
                DateFormat.getDateTimeInstance(DateFormat.MEDIUM, DateFormat.SHORT, context.resources.configuration.locales[0]).format(Date(item.date)),
                fontWeight = FontWeight.SemiBold, fontSize = 14.sp, modifier = Modifier.weight(1f),
            )
            Text(
                String.format(Locale.US, "\u2066%d×%d · %.1f MB\u2069", item.width, item.height, item.size / 1_048_576f),
                style = MonoDigits, color = Palette.TextDim,
            )
        }
    }
}
