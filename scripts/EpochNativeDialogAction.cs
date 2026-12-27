// EPOCH-only native UIA bridge for an already verified file-dialog control.
// The PowerShell caller owns executable identity, dialog ownership and path scope.
// COM prefixes match Windows SDK 10.0.26100.0 um/UIAutomationClient.h.
using System;
using System.Runtime.InteropServices;
using System.Text;

namespace EpochTesting
{
    public sealed class NativeDialogInspection
    {
        public int ProcessId { get; internal set; }
        public int WindowHandle { get; internal set; }
        public int ControlType { get; internal set; }
        public string Name { get; internal set; }
        public string AutomationId { get; internal set; }
        public bool Enabled { get; internal set; }
        public bool Offscreen { get; internal set; }
        public bool HasInvoke { get; internal set; }
    }

    public static class NativeDialogAction
    {
        private const int ButtonControlType = 50000;
        private const int SplitButtonControlType = 50031;
        private const int InvokePatternId = 10000;
        private static readonly Guid AutomationClassId = new Guid("ff48dba4-60ef-4201-aa87-54103eef594e");

        public static NativeDialogInspection Inspect(int windowHandle)
        {
            RequireWindows();
            Require(IsWindow(new IntPtr(windowHandle)), "NATIVE_UIA_WINDOW_MISSING");
            IUIAutomation automation = null;
            IUIAutomationElement element = null;
            try
            {
                automation = CreateAutomation();
                Check(automation.ElementFromHandle(new IntPtr(windowHandle), out element));
                Require(element != null, "NATIVE_UIA_ELEMENT_MISSING");
                return Read(element);
            }
            finally
            {
                Release(element);
                Release(automation);
            }
        }

        public static void Invoke(int windowHandle, int expectedProcessId,
            int expectedDialogHandle, string expectedName, string expectedAutomationId)
        {
            RequireWindows();
            Require((expectedName == "Open" || expectedName == "Save")
                ? expectedAutomationId == "1"
                : expectedName == "Cancel" && expectedAutomationId == "2",
                "NATIVE_UIA_ACTION_OUT_OF_SCOPE");
            Require(expectedProcessId > 0 && windowHandle != 0 && expectedDialogHandle != 0
                && windowHandle != expectedDialogHandle, "NATIVE_UIA_INVALID_IDENTITY");
            IUIAutomation automation = null;
            IUIAutomationElement element = null;
            IUIAutomationInvokePattern pattern = null;
            try
            {
                automation = CreateAutomation();
                Check(automation.ElementFromHandle(new IntPtr(windowHandle), out element));
                Require(element != null, "NATIVE_UIA_ELEMENT_MISSING");
                Validate(element, windowHandle, expectedProcessId, expectedDialogHandle,
                    expectedName, expectedAutomationId);
                Guid patternId = typeof(IUIAutomationInvokePattern).GUID;
                Check(element.GetCurrentPatternAs(InvokePatternId, ref patternId, out pattern));
                Require(pattern != null, "NATIVE_UIA_INVOKE_UNAVAILABLE");
                // Revalidate after pattern acquisition; no alternate action transport exists.
                Validate(element, windowHandle, expectedProcessId, expectedDialogHandle,
                    expectedName, expectedAutomationId);
                Check(pattern.Invoke());
            }
            finally
            {
                Release(pattern);
                Release(element);
                Release(automation);
            }
        }

        private static void Validate(IUIAutomationElement element, int windowHandle,
            int expectedProcessId, int expectedDialogHandle, string expectedName,
            string expectedAutomationId)
        {
            var state = Read(element);
            Require(state.ProcessId == expectedProcessId && state.WindowHandle == windowHandle,
                "NATIVE_UIA_IDENTITY_CHANGED");
            Require(state.Name.Replace("&", "") == expectedName
                && state.AutomationId == expectedAutomationId, "NATIVE_UIA_ACTION_CHANGED");
            Require(state.ControlType == ButtonControlType || state.ControlType == SplitButtonControlType,
                "NATIVE_UIA_CONTROL_TYPE_REFUSED=" + state.ControlType + "; Invoke=" + state.HasInvoke);
            Require(state.Enabled && !state.Offscreen && state.HasInvoke,
                "NATIVE_UIA_ACTION_UNAVAILABLE");
            var control = new IntPtr(windowHandle);
            var dialog = new IntPtr(expectedDialogHandle);
            Require(IsWindow(control) && IsWindow(dialog) && GetAncestor(control, 2) == dialog,
                "NATIVE_UIA_DIALOG_ANCESTRY_CHANGED");
            uint controlPid, dialogPid;
            Require(GetWindowThreadProcessId(control, out controlPid) != 0
                && GetWindowThreadProcessId(dialog, out dialogPid) != 0
                && controlPid == (uint)expectedProcessId && dialogPid == (uint)expectedProcessId,
                "NATIVE_UIA_PROCESS_CHANGED");
            var dialogClass = new StringBuilder(64);
            Require(GetClassNameW(dialog, dialogClass, dialogClass.Capacity) > 0
                && dialogClass.ToString() == "#32770", "NATIVE_UIA_DIALOG_CLASS_CHANGED");
            Require(IsWindowEnabled(control) && IsWindowVisible(control),
                "NATIVE_UIA_NATIVE_STATE_CHANGED");
        }

        private static NativeDialogInspection Read(IUIAutomationElement element)
        {
            return new NativeDialogInspection
            {
                ProcessId = Property<int>(element, 30002),
                WindowHandle = Property<int>(element, 30020),
                ControlType = Property<int>(element, 30003),
                Name = Property<string>(element, 30005),
                AutomationId = Property<string>(element, 30011),
                Enabled = Property<bool>(element, 30010),
                Offscreen = Property<bool>(element, 30022),
                HasInvoke = Property<bool>(element, 30031)
            };
        }

        private static T Property<T>(IUIAutomationElement element, int propertyId)
        {
            object value;
            Check(element.GetCurrentPropertyValue(propertyId, out value));
            Require(value is T, "NATIVE_UIA_PROPERTY_UNAVAILABLE=" + propertyId);
            return (T)value;
        }

        private static IUIAutomation CreateAutomation()
        {
            return (IUIAutomation)Activator.CreateInstance(Type.GetTypeFromCLSID(AutomationClassId, true));
        }

        private static void RequireWindows()
        {
            Require(RuntimeInformation.IsOSPlatform(OSPlatform.Windows), "WINDOWS_REQUIRED");
        }

        private static void Require(bool condition, string reason)
        {
            if (!condition) throw new InvalidOperationException(reason);
        }

        private static void Check(int result) { Marshal.ThrowExceptionForHR(result); }
        private static void Release(object value)
        {
            if (value != null && Marshal.IsComObject(value)) Marshal.ReleaseComObject(value);
        }

        [DllImport("user32.dll")]
        [return: MarshalAs(UnmanagedType.Bool)]
        private static extern bool IsWindow(IntPtr window);
        [DllImport("user32.dll")]
        private static extern IntPtr GetAncestor(IntPtr window, uint flags);
        [DllImport("user32.dll")]
        private static extern uint GetWindowThreadProcessId(IntPtr window, out uint processId);
        [DllImport("user32.dll", CharSet = CharSet.Unicode, ExactSpelling = true)]
        private static extern int GetClassNameW(IntPtr window, StringBuilder className, int capacity);
        [DllImport("user32.dll")]
        [return: MarshalAs(UnmanagedType.Bool)]
        private static extern bool IsWindowEnabled(IntPtr window);
        [DllImport("user32.dll")]
        [return: MarshalAs(UnmanagedType.Bool)]
        private static extern bool IsWindowVisible(IntPtr window);

        // Private ABI prefixes preserve every preceding SDK vtable slot. Unused
        // methods are never called; in particular this helper never sets focus.
        [ComImport, Guid("30cbe57d-d9d0-452a-ab13-7ac5ac4825ee"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
        private interface IUIAutomation
        {
            [PreserveSig] int CompareElements(IntPtr first, IntPtr second, out int same);
            [PreserveSig] int CompareRuntimeIds(IntPtr first, IntPtr second, out int same);
            [PreserveSig] int GetRootElement(out IntPtr root);
            [PreserveSig] int ElementFromHandle(IntPtr window, out IUIAutomationElement element);
        }

        [ComImport, Guid("d22108aa-8ac5-49a5-837b-37bbb3d7591e"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
        private interface IUIAutomationElement
        {
            [PreserveSig] int ReservedSetFocus();
            [PreserveSig] int GetRuntimeId(out IntPtr runtimeId);
            [PreserveSig] int FindFirst(int scope, IntPtr condition, out IntPtr found);
            [PreserveSig] int FindAll(int scope, IntPtr condition, out IntPtr found);
            [PreserveSig] int FindFirstBuildCache(int scope, IntPtr condition, IntPtr cache, out IntPtr found);
            [PreserveSig] int FindAllBuildCache(int scope, IntPtr condition, IntPtr cache, out IntPtr found);
            [PreserveSig] int BuildUpdatedCache(IntPtr cache, out IntPtr updated);
            [PreserveSig] int GetCurrentPropertyValue(int propertyId, [MarshalAs(UnmanagedType.Struct)] out object value);
            [PreserveSig] int GetCurrentPropertyValueEx(int propertyId, int ignoreDefault, [MarshalAs(UnmanagedType.Struct)] out object value);
            [PreserveSig] int GetCachedPropertyValue(int propertyId, [MarshalAs(UnmanagedType.Struct)] out object value);
            [PreserveSig] int GetCachedPropertyValueEx(int propertyId, int ignoreDefault, [MarshalAs(UnmanagedType.Struct)] out object value);
            [PreserveSig] int GetCurrentPatternAs(int patternId, ref Guid interfaceId,
                [MarshalAs(UnmanagedType.Interface)] out IUIAutomationInvokePattern pattern);
        }

        [ComImport, Guid("fb377fbe-8ea6-46d5-9c73-6499642d3059"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
        private interface IUIAutomationInvokePattern
        {
            [PreserveSig] int Invoke();
        }
    }
}
