# Pipeline

Document in, report out. Each box is one job.

```
Document
    |
    v
+--------------------------------------------------------------------+
| Ingest                                                             |
| Read pages, chunks, and fields; a field may carry location.        |
+--------------------------------------------------------------------+
    |
    v
+--------------------------------------------------------------------+
| Convert                                                            |
| Embed those chunks and write a .vera archive.                      |
+--------------------------------------------------------------------+
    |
    v
+--------------------------------------------------------------------+
| Lab report                                                         |
| Show the layout and the stored fields.                             |
+--------------------------------------------------------------------+
    |
    v
Report
```

Older archives still store highlight boxes on chunk `regions`. The lab shows those boxes as fields with location.
