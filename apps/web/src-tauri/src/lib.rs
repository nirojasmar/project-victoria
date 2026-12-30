use std::fs;
use std::io::Write;
use std::path::{Path, PathBuf};

use tauri::{AppHandle, Manager};

const SAVES_DIR_NAME: &str = "saves";
const INDEX_FILE_NAME: &str = "index.json";
const AUTOSAVE_FILE_NAME: &str = "autosave.neoworld.json.gz";
const SLOT_PREFIX: &str = "slot_";
const SLOT_SUFFIX: &str = ".neoworld.json.gz";
/// Límite razonable de dígitos para un número de slot; evita nombres absurdos.
const MAX_SLOT_DIGITS: usize = 4;

/// Solo se permiten los archivos propios de guardado dentro de `saves/`.
/// Cualquier ruta, separador o `..` queda rechazado antes de tocar el disco.
fn validate_save_file_name(file_name: &str) -> Result<(), String> {
    if file_name == INDEX_FILE_NAME || file_name == AUTOSAVE_FILE_NAME {
        return Ok(());
    }
    let slot = file_name
        .strip_prefix(SLOT_PREFIX)
        .and_then(|rest| rest.strip_suffix(SLOT_SUFFIX))
        .ok_or_else(|| format!("Nombre de archivo de guardado no permitido: {file_name}"))?;
    if slot.is_empty()
        || slot.len() > MAX_SLOT_DIGITS
        || !slot.bytes().all(|byte| byte.is_ascii_digit())
    {
        return Err(format!("Nombre de slot inválido: {file_name}"));
    }
    let number: u32 = slot
        .parse()
        .map_err(|_| format!("Nombre de slot inválido: {file_name}"))?;
    if number < 1 || slot.starts_with('0') {
        return Err(format!("Nombre de slot inválido: {file_name}"));
    }
    Ok(())
}

fn saves_dir(app: &AppHandle) -> Result<PathBuf, String> {
    let base = app
        .path()
        .app_data_dir()
        .map_err(|error| format!("No se pudo resolver appDataDir: {error}"))?;
    Ok(base.join(SAVES_DIR_NAME))
}

/// Escribe `data` en un `.tmp` y lo renombra sobre el destino final. Un fallo
/// intermedio deja el archivo anterior intacto y limpia el temporal.
fn write_atomic(dir: &Path, file_name: &str, data: &[u8]) -> Result<(), String> {
    fs::create_dir_all(dir).map_err(|error| format!("No se pudo crear saves/: {error}"))?;
    let target = dir.join(file_name);
    let tmp = dir.join(format!("{file_name}.tmp"));
    let write_result = (|| -> Result<(), String> {
        let mut file = fs::File::create(&tmp)
            .map_err(|error| format!("No se pudo crear el temporal: {error}"))?;
        file.write_all(data)
            .map_err(|error| format!("No se pudo escribir el temporal: {error}"))?;
        file.sync_all()
            .map_err(|error| format!("No se pudo sincronizar el temporal: {error}"))?;
        Ok(())
    })();
    if let Err(error) = write_result {
        let _ = fs::remove_file(&tmp);
        return Err(error);
    }
    if let Err(error) = fs::rename(&tmp, &target) {
        let _ = fs::remove_file(&tmp);
        return Err(format!("No se pudo reemplazar el guardado: {error}"));
    }
    Ok(())
}

#[tauri::command]
fn write_save_file(app: AppHandle, file_name: String, data: Vec<u8>) -> Result<(), String> {
    validate_save_file_name(&file_name)?;
    let dir = saves_dir(&app)?;
    write_atomic(&dir, &file_name, &data)
}

#[tauri::command]
fn read_save_file(app: AppHandle, file_name: String) -> Result<Option<Vec<u8>>, String> {
    validate_save_file_name(&file_name)?;
    let dir = saves_dir(&app)?;
    let path = dir.join(&file_name);
    match fs::read(&path) {
        Ok(bytes) => Ok(Some(bytes)),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(error) => Err(format!("No se pudo leer el guardado: {error}")),
    }
}

#[tauri::command]
fn delete_save_file(app: AppHandle, file_name: String) -> Result<bool, String> {
    validate_save_file_name(&file_name)?;
    let dir = saves_dir(&app)?;
    let path = dir.join(&file_name);
    match fs::remove_file(&path) {
        Ok(()) => Ok(true),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(false),
        Err(error) => Err(format!("No se pudo eliminar el guardado: {error}")),
    }
}

#[tauri::command]
fn list_save_files(app: AppHandle) -> Result<Vec<String>, String> {
    let dir = saves_dir(&app)?;
    if !dir.exists() {
        return Ok(Vec::new());
    }
    let entries = fs::read_dir(&dir).map_err(|error| format!("No se pudo listar saves/: {error}"))?;
    let mut names = Vec::new();
    for entry in entries.flatten() {
        let name = entry.file_name().to_string_lossy().to_string();
        if validate_save_file_name(&name).is_ok() {
            names.push(name);
        }
    }
    names.sort();
    Ok(names)
}

pub fn run() {
    tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![
            write_save_file,
            read_save_file,
            delete_save_file,
            list_save_files
        ])
        .run(tauri::generate_context!())
        .expect("error al iniciar NeoWorld");
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn accepts_only_known_save_file_names() {
        assert!(validate_save_file_name(INDEX_FILE_NAME).is_ok());
        assert!(validate_save_file_name(AUTOSAVE_FILE_NAME).is_ok());
        assert!(validate_save_file_name("slot_1.neoworld.json.gz").is_ok());
        assert!(validate_save_file_name("slot_3.neoworld.json.gz").is_ok());
        for bad in [
            "",
            "../index.json",
            "saves/index.json",
            "slot_0.neoworld.json.gz",
            "slot_01.neoworld.json.gz",
            "slot_1/../../evil.neoworld.json.gz",
            "slot_x.neoworld.json.gz",
            "slot_99999.neoworld.json.gz",
            "other.json",
        ] {
            assert!(validate_save_file_name(bad).is_err(), "debió rechazar {bad}");
        }
    }

    #[test]
    fn atomic_write_replaces_file_and_cleans_up_temp() {
        let dir = std::env::temp_dir().join(format!(
            "neoworld-tauri-test-{}",
            std::process::id()
        ));
        let _ = fs::remove_dir_all(&dir);
        write_atomic(&dir, INDEX_FILE_NAME, b"first").unwrap();
        write_atomic(&dir, INDEX_FILE_NAME, b"second").unwrap();
        assert_eq!(fs::read(dir.join(INDEX_FILE_NAME)).unwrap(), b"second");
        assert!(!dir.join(format!("{INDEX_FILE_NAME}.tmp")).exists());
        let _ = fs::remove_dir_all(&dir);
    }
}
