# Qualified PPIS Asuna dependency

PPIS uses Asuna Cognition Core 1.0.0, GPL-3.0-only, pinned to the public commit in recipe.json. The 148 source fingerprints in python-files.sha256.json match the installed baseline. This is a library recipe, not a copy of the old experiment, a DSH runtime or a database.

## Rebuild

Use Windows x64 Python 3.13.3 and an Asuna Git checkout containing that exact commit. For a fresh checkout, clone https://github.com/eamars/AsunaCognitionCore; its working tree is ignored by this build. From the Polaris root:

```powershell
python .\deploy\ppis-bootstrap.py --upstream <asuna-checkout>
```

The default output is ignored `.private/ppis/runtime`. The script refuses an existing destination. It extracts only the recorded Python source and original LICENSE from the immutable upstream commit, applies native-dsh.patch, restores the two recorded CRLF files and verifies every source hash. It then builds a separate `.venv`, installs the hash-locked requirements and checks package dependencies. It never starts or stops services. `--wheels <directory>` permits an offline build from matching wheels; `--runtime <new-directory>` permits a separate candidate.

The lock targets the currently qualified Windows/Python combination. Other platforms or Python versions require their own reviewed wheel hashes. Generated environments and downloaded wheels are replaceable outputs and are not uploaded.

## Preserved adaptations

Only context.py and render.py differ from pinned upstream: support the existing source-window dictionary shape and existing native DSH persona composition. These are the exact adaptations present in the accepted installation, not newly invented behavior. The historical vendor worktree has other changes; none are read or replayed by this recipe.

The complete upstream Python library is reconstructed with original relative names; it is not merged into Polaris source. The original GPL license is retained as LICENSE, the patch is source, and the upstream repository and immutable revision are recorded.
