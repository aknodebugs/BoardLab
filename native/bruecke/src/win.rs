//! Was die Standardbibliothek von Windows nicht kann: Kindprozess an die eigene Lebenszeit binden, Prozesse ansehen.
use std::ffi::c_void;
use std::os::windows::io::AsRawHandle;
use std::process::Child;

type Handle = *mut c_void;
#[repr(C)]
struct JobLimits { process_time: i64, job_time: i64, flags: u32, min_set: usize, max_set: usize, active: u32, affinity: usize, priority: u32, scheduling: u32, io: [u64; 6], process_memory: usize, job_memory: usize, peak_process: usize, peak_job: usize }
#[repr(C)]
struct ProcessEntry { size: u32, usage: u32, pid: u32, heap: usize, module: u32, threads: u32, parent: u32, priority: i32, flags: u32, name: [u16; 260] }
#[link(name = "kernel32")]
unsafe extern "system" {
    fn CreateJobObjectW(attributes: *const c_void, name: *const u16) -> Handle;
    fn SetInformationJobObject(job: Handle, class: i32, info: *const c_void, len: u32) -> i32;
    fn AssignProcessToJobObject(job: Handle, process: Handle) -> i32;
    fn CreateToolhelp32Snapshot(flags: u32, pid: u32) -> Handle;
    fn Process32FirstW(snapshot: Handle, entry: *mut ProcessEntry) -> i32;
    fn Process32NextW(snapshot: Handle, entry: *mut ProcessEntry) -> i32;
    fn CloseHandle(h: Handle) -> i32;
}

/// Endet der Vermittler – egal wie –, beendet Windows auch den Server
pub struct Job(Handle);
impl Job {
    pub fn new() -> Job {
        unsafe {
            let job = CreateJobObjectW(std::ptr::null(), std::ptr::null());
            let mut l: JobLimits = std::mem::zeroed();
            l.flags = 0x2000; // JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE
            if !job.is_null() { SetInformationJobObject(job, 9, &l as *const JobLimits as *const c_void, size_of::<JobLimits>() as u32); }
            Job(job)
        }
    }
    pub fn add(&self, c: &Child) { if !self.0.is_null() { unsafe { AssignProcessToJobObject(self.0, c.as_raw_handle() as Handle); } } }
}

/// Laufende Prozesse: Nummer und Programmname (klein geschrieben)
pub fn processes() -> Vec<(u32, String)> {
    let mut out = Vec::new();
    unsafe {
        let s = CreateToolhelp32Snapshot(2, 0);
        if s as isize == -1 { return out }
        let mut e: ProcessEntry = std::mem::zeroed();
        e.size = size_of::<ProcessEntry>() as u32;
        let mut more = Process32FirstW(s, &mut e);
        while more != 0 {
            let n = e.name.iter().position(|c| *c == 0).unwrap_or(260);
            out.push((e.pid, String::from_utf16_lossy(&e.name[..n]).to_lowercase()));
            more = Process32NextW(s, &mut e);
        }
        CloseHandle(s);
    }
    out
}

#[cfg(test)]
mod tests {
    #[test]
    fn sieht_sich_selbst() { assert_eq!(size_of::<super::JobLimits>(), 144); assert_eq!(size_of::<super::ProcessEntry>(), 568); assert!(super::processes().iter().any(|p| p.0 == std::process::id())) }
}
