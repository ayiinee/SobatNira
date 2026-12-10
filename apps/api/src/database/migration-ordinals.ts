// Released identities are full filenames. Never rename a migration already recorded by a database.
// These two merged release groups are pinned; later ordinal collisions remain errors.
const released = {
  "business": {
    "001": {
      "001_access.sql": null,
      "001_b1_production.sql": null
    },
    "011": {
      "011_b1_kg_compat.sql": null,
      "011_ocr_truck_intake.sql": null
    },
    "012": {
      "012_atomic_batch_nira.sql": null,
      "012_ocr_milling_source.sql": null
    },
    "013": {
      "013_ocr_milling_labels.sql": null,
      "013_sugar_stock_kg_compat.sql": null
    },
    "045": {
      "045_juice_top_up.sql": "f88cde89c033a9b8860ad0e5eeb4396f0d659b0add08e8c701f4152f1f338ff0",
      "045_production_read_cache.sql": "6e127bd49e2b3678baa747d7fadaa8095810af8196aea20faece1509ab576fd1"
    }
  },
  "ocr": {
    "016": {
      "016_kloter_identity.sql": "c649fe090d16a41b1f54a94ad9ee6a7ba9435527a5e9a478d52ebf2c9d4e30f1",
      "016_production_read_cache.sql": "1fc641115d24c32d072c8a99b79c7296ca7cac06529b8695a83eeac5aa2ad709"
    }
  }
} as const;
type Source = {name:string;checksum:string};
export function validateMigrationOrdinals(kind:'business'|'ocr',sources:Source[]) {
  const known:Record<string,Record<string,string|null>>=released[kind];
  const byName=new Map(sources.map(source=>[source.name,source.checksum]));
  for(const group of Object.values(known)) for(const [name,checksum] of Object.entries(group)) {
    if(checksum!==null && byName.get(name)!==checksum) throw new Error('Released migration identity changed: '+name);
  }
  const groups=new Map<string,string[]>();
  for(const source of sources) {
    const ordinal=source.name.split('_')[0];
    groups.set(ordinal,[...(groups.get(ordinal)??[]),source.name]);
  }
  for(const [ordinal,names] of groups) if(names.length>1) {
    if(!known[ordinal] || JSON.stringify([...names].sort())!==JSON.stringify(Object.keys(known[ordinal]).sort()))
      throw new Error('Unexpected migration ordinal collision: '+kind+'/'+ordinal);
  }
}
