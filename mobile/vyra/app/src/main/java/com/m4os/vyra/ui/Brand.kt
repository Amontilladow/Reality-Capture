package com.m4os.vyra.ui

import androidx.compose.foundation.Image
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.layout.ContentScale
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

/** The logo block of the design board: lockup, descriptor, light line. Left to right in every language. */
@Composable
fun BrandLockup(modifier: Modifier = Modifier) {
    CompositionLocalProvider(LocalLayoutDirection provides LayoutDirection.Ltr) {
        Column(modifier.fillMaxWidth(), horizontalAlignment = Alignment.CenterHorizontally) {
            Image(
                painterResource(R.drawable.brand_lockup), stringResource(R.string.app_name),
                Modifier.widthIn(max = 340.dp).fillMaxWidth(), contentScale = ContentScale.FillWidth,
            )
            Spacer(Modifier.height(10.dp))
            Text(DESCRIPTOR, color = Palette.White, fontSize = 12.sp, fontWeight = FontWeight.Medium, letterSpacing = 4.5.sp, maxLines = 1)
            Spacer(Modifier.height(12.dp))
            Image(painterResource(R.drawable.brand_horizon), null, Modifier.fillMaxWidth(), contentScale = ContentScale.FillWidth)
        }
    }
}

/** Home hero: the logo block with the building from the design board behind it. */
@Composable
fun BrandHero(modifier: Modifier = Modifier) {
    CompositionLocalProvider(LocalLayoutDirection provides LayoutDirection.Ltr) {
        Box(modifier.fillMaxWidth()) {
            Image(
                painterResource(R.drawable.brand_building), null,
                Modifier.align(Alignment.TopEnd).height(190.dp).alpha(0.6f), contentScale = ContentScale.FillHeight,
            )
            BrandLockup(Modifier.padding(top = 68.dp))
        }
    }
}

/** "Capture · Explore · Build better". */
@Composable
fun BrandTagline(modifier: Modifier = Modifier) {
    Image(painterResource(R.drawable.brand_tagline), null, modifier.fillMaxWidth().height(18.dp))
}
