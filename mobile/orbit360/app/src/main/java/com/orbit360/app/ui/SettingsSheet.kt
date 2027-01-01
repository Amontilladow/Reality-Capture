package com.orbit360.app.ui

import android.content.Context
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource
import com.orbit360.app.R
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.RestartAlt
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.Text
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.orbit360.app.BuildConfig
import com.orbit360.app.camera.CameraInfo
import com.orbit360.app.data.Settings
import java.util.Locale
import kotlin.math.roundToInt

/** Co trzeba odświeżyć po zmianie ustawienia. */
interface SettingsEffects {
    fun cameraChanged() {}
    fun canvasChanged() {}
    fun exposureChanged() {}
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun SettingsSheet(
    settings: Settings,
    camera: CameraInfo?,
    maxTexture: Int,
    effects: SettingsEffects,
    onDismiss: () -> Unit,
) {
    val context = LocalContext.current
    val state = rememberModalBottomSheetState(skipPartiallyExpanded = true)
    ModalBottomSheet(onDismissRequest = onDismiss, sheetState = state, containerColor = Palette.Panel, scrimColor = Palette.Scrim) {
        Column(
            Modifier
                .fillMaxWidth()
                .verticalScroll(rememberScrollState())
                .padding(horizontal = 20.dp)
                .navigationBarsPadding(),
        ) {
            Text(stringResource(R.string.settings), fontSize = 24.sp, fontWeight = FontWeight.Bold)

            SectionTitle(stringResource(R.string.section_quality))
            val sizes = settings.canvasSizes(maxTexture)
            ChoiceRow(
                stringResource(R.string.pano_resolution), sizes, settings.effectiveCanvas(maxTexture),
                { "${it / 1024}K" },
                { canvasDetail(context, it) },
            ) {
                settings.canvasWidth = it
                effects.canvasChanged()
                if (settings.frameHeight == 0) effects.cameraChanged()
            }
            val auto = Settings.autoFrameHeight(settings.effectiveCanvas(maxTexture))
            ChoiceRow(
                stringResource(R.string.frame_resolution), listOf(0) + Settings.FRAME_HEIGHTS, settings.frameHeight,
                { if (it == 0) context.getString(R.string.auto) else "${it}p" },
                { h ->
                    val base = if (h == 0) context.getString(R.string.frame_auto, "${auto}p") else context.getString(R.string.frame_fixed, "${h}px")
                    val now = camera?.let { " " + context.getString(R.string.frame_now, "\u2066${it.frameH}×${it.frameW}\u2069") } ?: ""
                    val heavy = if ((if (h == 0) auto else h) >= 2560) " " + context.getString(R.string.frame_heavy) else ""
                    base + now + heavy
                },
            ) {
                settings.frameHeight = it
                effects.cameraChanged()
            }

            ToggleRow(stringResource(R.string.full_sphere), stringResource(R.string.full_sphere_detail), settings.fullSphere) {
                settings.fullSphere = it
            }

            SectionTitle(stringResource(R.string.section_camera))
            if (camera != null && camera.evMax > camera.evMin) {
                var ev by remember { mutableFloatStateOf(settings.exposure.toFloat()) }
                SliderRow(
                    stringResource(R.string.exposure), ev, camera.evMin.toFloat()..camera.evMax.toFloat(),
                    { String.format(Locale.US, "%+.1f EV", it.roundToInt() * camera.evStep) },
                    stringResource(R.string.exposure_detail),
                    steps = (camera.evMax - camera.evMin - 1).coerceAtLeast(0),
                    onChange = { ev = it },
                    onDone = {
                        settings.exposure = ev.roundToInt()
                        effects.exposureChanged()
                    },
                )
            }
            if (camera != null && camera.minZoom < 1f) {
                ToggleRow(stringResource(R.string.wide), stringResource(R.string.wide_detail, String.format(Locale.US, "%.1f", camera.minZoom)), settings.wide) {
                    settings.wide = it
                    effects.cameraChanged()
                }
            }
            if (camera == null) {
                Text(stringResource(R.string.camera_later), fontSize = 13.sp, color = Palette.TextDim)
            }

            LanguagePicker()

            SectionTitle(stringResource(R.string.section_general))
            ToggleRow(stringResource(R.string.sound), stringResource(R.string.sound_detail), settings.feedback) { settings.feedback = it }
            Spacer(Modifier.height(8.dp))
            OutlineButton(stringResource(R.string.reset_defaults), Icons.Outlined.RestartAlt) {
                settings.resetAll()
                effects.canvasChanged()
                effects.cameraChanged()
                effects.exposureChanged()
            }

            SectionTitle(stringResource(R.string.section_about))
            About()
            Spacer(Modifier.height(28.dp))
        }
    }
}

private fun canvasDetail(context: Context, w: Int): String {
    val mpx = w.toLong() * (w / 2) / 1_000_000
    val base = context.getString(R.string.canvas_detail, "$w", "${w / 2}", "$mpx")
    return when {
        w >= 16384 -> "$base · " + context.getString(R.string.canvas_16k)
        w >= 8192 -> "$base · " + context.getString(R.string.canvas_8k)
        else -> base
    }
}
