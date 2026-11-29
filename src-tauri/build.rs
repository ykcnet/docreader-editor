fn main() {
    // Windows 的 DPI 感知一定要寫在 manifest 裡才可靠；
    // 只用執行期的 SetProcessDpiAwarenessContext 會被忽略，
    // 造成 DPI-unaware → 視窗被 Windows 虛擬化放大、WebView2 比例不一致。
    #[cfg(windows)]
    {
        let windows_attributes = tauri_build::WindowsAttributes::new().app_manifest(
            r#"<?xml version="1.0" encoding="utf-8"?>
<assembly xmlns="urn:schemas-microsoft-com:asm.v1" manifestVersion="1.0">
  <dependency>
    <dependentAssembly>
      <assemblyIdentity type="win32" name="Microsoft.Windows.Common-Controls"
        version="6.0.0.0" processorArchitecture="*" publicKeyToken="6595b64144ccf1df" language="*" />
    </dependentAssembly>
  </dependency>
  <application xmlns="urn:schemas-microsoft-com:asm.v3">
    <windowsSettings>
      <dpiAware xmlns="http://schemas.microsoft.com/SMI/2005/WindowsSettings">true/pm</dpiAware>
      <dpiAwareness xmlns="http://schemas.microsoft.com/SMI/2016/WindowsSettings">PerMonitorV2</dpiAwareness>
      <longPathAware xmlns="http://schemas.microsoft.com/SMI/2016/WindowsSettings">true</longPathAware>
      <activeCodePage xmlns="http://schemas.microsoft.com/SMI/2019/WindowsSettings">UTF-8</activeCodePage>
    </windowsSettings>
  </application>
  <compatibility xmlns="urn:schemas-microsoft-com:compatibility.v1">
    <application>
      <supportedOS Id="{8e0f7a12-bfb3-4fe8-b9a5-48fd50a15a9a}" />
    </application>
  </compatibility>
</assembly>"#,
        );
        tauri_build::try_build(
            tauri_build::Attributes::new().windows_attributes(windows_attributes),
        )
        .expect("執行 tauri-build 失敗");
    }

    #[cfg(not(windows))]
    tauri_build::build();
}
