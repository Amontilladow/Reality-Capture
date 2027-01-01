package com.m4os.vyra.ui

import androidx.compose.foundation.Image
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.height
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.m4os.vyra.R

/** Product descriptor. Part of the brand, so it is not translated. */
private const val DESCRIPTOR = "360° REALITY CAPTURE"

/** Horizontal lockup with the descriptor. Always left to right, also in Arabic. */
@Composable
fun BrandLockup(modifier: Modifier = Modifier) {
    val outer = LocalLayoutDirection.current
    val align = if (outer == LayoutDirection.Rtl) Alignment.End else Alignment.Start
    CompositionLocalProvider(LocalLayoutDirection provides LayoutDirection.Ltr) {
        Column(modifier, horizontalAlignment = align) {
            Image(painterResource(R.drawable.brand_lockup), stringResource(R.string.app_name), Modifier.height(46.dp))
            Spacer(Modifier.height(4.dp))
            Text(DESCRIPTOR, color = Palette.TextDim, fontSize = 10.sp, fontWeight = FontWeight.SemiBold, letterSpacing = 3.sp)
        }
    }
}
