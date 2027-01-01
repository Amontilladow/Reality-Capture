package com.orbit360.app.data

import androidx.annotation.StringRes
import com.orbit360.app.R
/** Ciągłe malowanie albo zdjęcia w punktach siatki. */
enum class CaptureMode(@StringRes val label: Int, @StringRes val detail: Int) {
    CONTINUOUS(R.string.mode_paint, R.string.mode_paint_detail),
    POINTS(R.string.mode_points, R.string.mode_points_detail),
}

/** Jaki fragment sfery ma powstać (siatka punktów i licznik pokrycia). */
enum class CaptureRange(@StringRes val label: Int, @StringRes val detail: Int, val latMin: Float, val latMax: Float, val lonSpan: Float) {
    SPHERE(R.string.range_sphere, R.string.range_sphere_detail, -90f, 90f, 360f),
    NO_NADIR(R.string.range_no_nadir, R.string.range_no_nadir_detail, -60f, 90f, 360f),
    BAND(R.string.range_band, R.string.range_band_detail, -30f, 30f, 360f),
    HALF(R.string.range_half, R.string.range_half_detail, -45f, 45f, 180f),
}
