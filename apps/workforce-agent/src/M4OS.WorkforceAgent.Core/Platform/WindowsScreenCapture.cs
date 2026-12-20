using System.Drawing.Drawing2D;
using System.Drawing.Imaging;

namespace M4OS.WorkforceAgent.Core.Platform;

/// <summary>
/// The whole virtual screen (every monitor) with GDI CopyFromScreen. The process is per-monitor DPI aware (app
/// manifest), so the capture is in physical pixels and not cropped. The image is scaled, JPEG-encoded in memory and
/// returned as bytes: it is never written to disk.
/// </summary>
public sealed class WindowsScreenCapture : IScreenCapture
{
    public byte[]? CaptureJpeg(int maxLongSide, int quality, int maxBytes)
    {
        var area = System.Windows.Forms.SystemInformation.VirtualScreen;
        if (area.Width <= 0 || area.Height <= 0) return null;

        using var full = new System.Drawing.Bitmap(area.Width, area.Height, PixelFormat.Format24bppRgb);
        using (var g = System.Drawing.Graphics.FromImage(full))
        {
            g.CopyFromScreen(area.Left, area.Top, 0, 0, area.Size, System.Drawing.CopyPixelOperation.SourceCopy);
        }

        var scale = Math.Min(1.0, (double)maxLongSide / Math.Max(area.Width, area.Height));
        using var scaled = scale < 1.0 ? Resize(full, scale) : null;
        var image = scaled ?? full;

        foreach (var q in new[] { quality, 50, 35 }.Where(x => x <= quality).Distinct())
        {
            var bytes = Encode(image, q);
            if (bytes.Length <= maxBytes) return bytes;
        }
        return null;
    }

    private static System.Drawing.Bitmap Resize(System.Drawing.Bitmap source, double scale)
    {
        var width = Math.Max(1, (int)Math.Round(source.Width * scale));
        var height = Math.Max(1, (int)Math.Round(source.Height * scale));
        var result = new System.Drawing.Bitmap(width, height, PixelFormat.Format24bppRgb);
        try
        {
            using var g = System.Drawing.Graphics.FromImage(result);
            g.InterpolationMode = InterpolationMode.HighQualityBicubic;
            g.PixelOffsetMode = PixelOffsetMode.HighQuality;
            g.CompositingQuality = CompositingQuality.HighQuality;
            g.DrawImage(source, new System.Drawing.Rectangle(0, 0, width, height));
            return result;
        }
        catch
        {
            result.Dispose();
            throw;
        }
    }

    private static byte[] Encode(System.Drawing.Image image, int quality)
    {
        var codec = ImageCodecInfo.GetImageEncoders().First(c => c.FormatID == ImageFormat.Jpeg.Guid);
        using var parameters = new EncoderParameters(1);
        parameters.Param[0] = new EncoderParameter(System.Drawing.Imaging.Encoder.Quality, (long)quality);
        using var stream = new MemoryStream();
        image.Save(stream, codec, parameters);
        return stream.ToArray();
    }
}
