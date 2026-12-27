export namespace app {

	export class TaskSnapshot {
	    pars: odfr.ParFile[];
	    odf?: odfr.OdfFile;
	    diagnostics: odfr.Diagnostic[];
	    inheritance: any[];

	    static createFrom(source: any = {}) {
	        return new TaskSnapshot(source);
	    }

	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.pars = this.convertValues(source["pars"], odfr.ParFile);
	        this.odf = this.convertValues(source["odf"], odfr.OdfFile);
	        this.diagnostics = this.convertValues(source["diagnostics"], odfr.Diagnostic);
	        this.inheritance = source["inheritance"];
	    }

		convertValues(a: any, classs: any, asMap: boolean = false): any {
		    if (!a) {
		        return a;
		    }
		    if (a.slice && a.map) {
		        return (a as any[]).map(elem => this.convertValues(elem, classs));
		    } else if ("object" === typeof a) {
		        if (asMap) {
		            for (const key of Object.keys(a)) {
		                a[key] = new classs(a[key]);
		            }
		            return a;
		        }
		        return new classs(a);
		    }
		    return a;
		}
	}
	export class WorkspaceSnapshot {
	    dir: string;
	    namFiles: string[];
	    nam?: odfr.NamFile;
	    files: workspace.FileStatus[];
	    labels: string[];
	    activeLabel?: string;
	    activeModelId?: string;
	    activeManaged?: boolean;
	    activeOrigin?: workspace.ModelingOrigin;
	    scan?: workspace.InitScan;
	    tasks: TaskSnapshot[];
	    revision: string;
	    watchRevision?: string;
	    issues: string[];

	    static createFrom(source: any = {}) {
	        return new WorkspaceSnapshot(source);
	    }

	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.dir = source["dir"];
	        this.namFiles = source["namFiles"];
	        this.nam = this.convertValues(source["nam"], odfr.NamFile);
	        this.files = this.convertValues(source["files"], workspace.FileStatus);
	        this.labels = source["labels"];
	        this.activeLabel = source["activeLabel"];
	        this.activeModelId = source["activeModelId"];
	        this.activeManaged = source["activeManaged"];
	        this.activeOrigin = this.convertValues(source["activeOrigin"], workspace.ModelingOrigin);
	        this.scan = this.convertValues(source["scan"], workspace.InitScan);
	        this.tasks = this.convertValues(source["tasks"], TaskSnapshot);
	        this.revision = source["revision"];
	        this.watchRevision = source["watchRevision"];
	        this.issues = source["issues"];
	    }

		convertValues(a: any, classs: any, asMap: boolean = false): any {
		    if (!a) {
		        return a;
		    }
		    if (a.slice && a.map) {
		        return (a as any[]).map(elem => this.convertValues(elem, classs));
		    } else if ("object" === typeof a) {
		        if (asMap) {
		            for (const key of Object.keys(a)) {
		                a[key] = new classs(a[key]);
		            }
		            return a;
		        }
		        return new classs(a);
		    }
		    return a;
		}
	}
	export class BuildNamWorkspaceResult {
	    namPath: string;
	    backup?: string;
	    createdFiles?: string[];
	    workspace?: WorkspaceSnapshot;

	    static createFrom(source: any = {}) {
	        return new BuildNamWorkspaceResult(source);
	    }

	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.namPath = source["namPath"];
	        this.backup = source["backup"];
	        this.createdFiles = source["createdFiles"];
	        this.workspace = this.convertValues(source["workspace"], WorkspaceSnapshot);
	    }

		convertValues(a: any, classs: any, asMap: boolean = false): any {
		    if (!a) {
		        return a;
		    }
		    if (a.slice && a.map) {
		        return (a as any[]).map(elem => this.convertValues(elem, classs));
		    } else if ("object" === typeof a) {
		        if (asMap) {
		            for (const key of Object.keys(a)) {
		                a[key] = new classs(a[key]);
		            }
		            return a;
		        }
		        return new classs(a);
		    }
		    return a;
		}
	}
	export class CompareRunsRequest {
	    dir: string;
	    namPath: string;
	    task: number;
	    spectrum: number;
	    labelA: string;
	    labelB: string;

	    static createFrom(source: any = {}) {
	        return new CompareRunsRequest(source);
	    }

	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.dir = source["dir"];
	        this.namPath = source["namPath"];
	        this.task = source["task"];
	        this.spectrum = source["spectrum"];
	        this.labelA = source["labelA"];
	        this.labelB = source["labelB"];
	    }
	}
	export class ConditionsComparison {
	    status: string;
	    differences?: string[];
	    manifestA?: workspace.RunManifest;
	    manifestB?: workspace.RunManifest;

	    static createFrom(source: any = {}) {
	        return new ConditionsComparison(source);
	    }

	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.status = source["status"];
	        this.differences = source["differences"];
	        this.manifestA = this.convertValues(source["manifestA"], workspace.RunManifest);
	        this.manifestB = this.convertValues(source["manifestB"], workspace.RunManifest);
	    }

		convertValues(a: any, classs: any, asMap: boolean = false): any {
		    if (!a) {
		        return a;
		    }
		    if (a.slice && a.map) {
		        return (a as any[]).map(elem => this.convertValues(elem, classs));
		    } else if ("object" === typeof a) {
		        if (asMap) {
		            for (const key of Object.keys(a)) {
		                a[key] = new classs(a[key]);
		            }
		            return a;
		        }
		        return new classs(a);
		    }
		    return a;
		}
	}
	export class TaskInputs {
	    pars: odfr.ParFile[];
	    odf?: odfr.OdfFile;

	    static createFrom(source: any = {}) {
	        return new TaskInputs(source);
	    }

	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.pars = this.convertValues(source["pars"], odfr.ParFile);
	        this.odf = this.convertValues(source["odf"], odfr.OdfFile);
	    }

		convertValues(a: any, classs: any, asMap: boolean = false): any {
		    if (!a) {
		        return a;
		    }
		    if (a.slice && a.map) {
		        return (a as any[]).map(elem => this.convertValues(elem, classs));
		    } else if ("object" === typeof a) {
		        if (asMap) {
		            for (const key of Object.keys(a)) {
		                a[key] = new classs(a[key]);
		            }
		            return a;
		        }
		        return new classs(a);
		    }
		    return a;
		}
	}
	export class CreateModelingRequest {
	    dir: string;
	    namPath: string;
	    name: string;
	    sourceLabel?: string;
	    sourceTask?: number;
	    originKind?: string;
	    revision: string;
	    tasks: TaskInputs[];

	    static createFrom(source: any = {}) {
	        return new CreateModelingRequest(source);
	    }

	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.dir = source["dir"];
	        this.namPath = source["namPath"];
	        this.name = source["name"];
	        this.sourceLabel = source["sourceLabel"];
	        this.sourceTask = source["sourceTask"];
	        this.originKind = source["originKind"];
	        this.revision = source["revision"];
	        this.tasks = this.convertValues(source["tasks"], TaskInputs);
	    }

		convertValues(a: any, classs: any, asMap: boolean = false): any {
		    if (!a) {
		        return a;
		    }
		    if (a.slice && a.map) {
		        return (a as any[]).map(elem => this.convertValues(elem, classs));
		    } else if ("object" === typeof a) {
		        if (asMap) {
		            for (const key of Object.keys(a)) {
		                a[key] = new classs(a[key]);
		            }
		            return a;
		        }
		        return new classs(a);
		    }
		    return a;
		}
	}
	export class DatToEsrRequest {
	    dir: string;
	    namPath: string;
	    label: string;
	    task: number;
	    spectrum: number;
	    source: string;
	    mode: string;
	    newFilename: string;
	    noiseSNR: number;
	    seed: string;
	    saveTruthPar: boolean;

	    static createFrom(source: any = {}) {
	        return new DatToEsrRequest(source);
	    }

	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.dir = source["dir"];
	        this.namPath = source["namPath"];
	        this.label = source["label"];
	        this.task = source["task"];
	        this.spectrum = source["spectrum"];
	        this.source = source["source"];
	        this.mode = source["mode"];
	        this.newFilename = source["newFilename"];
	        this.noiseSNR = source["noiseSNR"];
	        this.seed = source["seed"];
	        this.saveTruthPar = source["saveTruthPar"];
	    }
	}
	export class DatToEsrResult {
	    workspace?: WorkspaceSnapshot;
	    filename: string;
	    backup: string;
	    seed: string;

	    static createFrom(source: any = {}) {
	        return new DatToEsrResult(source);
	    }

	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.workspace = this.convertValues(source["workspace"], WorkspaceSnapshot);
	        this.filename = source["filename"];
	        this.backup = source["backup"];
	        this.seed = source["seed"];
	    }

		convertValues(a: any, classs: any, asMap: boolean = false): any {
		    if (!a) {
		        return a;
		    }
		    if (a.slice && a.map) {
		        return (a as any[]).map(elem => this.convertValues(elem, classs));
		    } else if ("object" === typeof a) {
		        if (asMap) {
		            for (const key of Object.keys(a)) {
		                a[key] = new classs(a[key]);
		            }
		            return a;
		        }
		        return new classs(a);
		    }
		    return a;
		}
	}
	export class DraftCache {
	    version: number;
	    dir: string;
	    namPath: string;
	    modelId?: string;
	    modelingLabel?: string;
	    revision: string;
	    savedAt: string;
	    stepCount: number;
	    lastLabel?: string;
	    nam?: odfr.NamFile;
	    tasks: TaskInputs[];

	    static createFrom(source: any = {}) {
	        return new DraftCache(source);
	    }

	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.version = source["version"];
	        this.dir = source["dir"];
	        this.namPath = source["namPath"];
	        this.modelId = source["modelId"];
	        this.modelingLabel = source["modelingLabel"];
	        this.revision = source["revision"];
	        this.savedAt = source["savedAt"];
	        this.stepCount = source["stepCount"];
	        this.lastLabel = source["lastLabel"];
	        this.nam = this.convertValues(source["nam"], odfr.NamFile);
	        this.tasks = this.convertValues(source["tasks"], TaskInputs);
	    }

		convertValues(a: any, classs: any, asMap: boolean = false): any {
		    if (!a) {
		        return a;
		    }
		    if (a.slice && a.map) {
		        return (a as any[]).map(elem => this.convertValues(elem, classs));
		    } else if ("object" === typeof a) {
		        if (asMap) {
		            for (const key of Object.keys(a)) {
		                a[key] = new classs(a[key]);
		            }
		            return a;
		        }
		        return new classs(a);
		    }
		    return a;
		}
	}
	export class ErrorInfo {
	    code: string;
	    message: string;
	    params?: Record<string, string>;

	    static createFrom(source: any = {}) {
	        return new ErrorInfo(source);
	    }

	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.code = source["code"];
	        this.message = source["message"];
	        this.params = source["params"];
	    }
	}
	export class ExportSyntheticResult {
	    dir: string;
	    namPath: string;
	    filename: string;
	    backup: string;
	    seed: string;
	    workspace?: WorkspaceSnapshot;

	    static createFrom(source: any = {}) {
	        return new ExportSyntheticResult(source);
	    }

	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.dir = source["dir"];
	        this.namPath = source["namPath"];
	        this.filename = source["filename"];
	        this.backup = source["backup"];
	        this.seed = source["seed"];
	        this.workspace = this.convertValues(source["workspace"], WorkspaceSnapshot);
	    }

		convertValues(a: any, classs: any, asMap: boolean = false): any {
		    if (!a) {
		        return a;
		    }
		    if (a.slice && a.map) {
		        return (a as any[]).map(elem => this.convertValues(elem, classs));
		    } else if ("object" === typeof a) {
		        if (asMap) {
		            for (const key of Object.keys(a)) {
		                a[key] = new classs(a[key]);
		            }
		            return a;
		        }
		        return new classs(a);
		    }
		    return a;
		}
	}
	export class ExternalChangeStatus {
	    changed: boolean;
	    currentRevision: string;
	    changedFiles?: string[];

	    static createFrom(source: any = {}) {
	        return new ExternalChangeStatus(source);
	    }

	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.changed = source["changed"];
	        this.currentRevision = source["currentRevision"];
	        this.changedFiles = source["changedFiles"];
	    }
	}
	export class FractionDiff {
	    site: number;
	    a?: number;
	    b?: number;
	    delta?: number;

	    static createFrom(source: any = {}) {
	        return new FractionDiff(source);
	    }

	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.site = source["site"];
	        this.a = source["a"];
	        this.b = source["b"];
	        this.delta = source["delta"];
	    }
	}
	export class InspectSpectrumRequest {
	    dir?: string;
	    path: string;
	    xCol: number;
	    yCol: number;

	    static createFrom(source: any = {}) {
	        return new InspectSpectrumRequest(source);
	    }

	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.dir = source["dir"];
	        this.path = source["path"];
	        this.xCol = source["xCol"];
	        this.yCol = source["yCol"];
	    }
	}
	export class InspectedSpectrum {
	    path: string;
	    format: string;
	    sourceName: string;
	    x: number[];
	    y: number[];
	    freqGHz: number;
	    detectedUnit: string;
	    columnCount: number;
	    columnNames: string[];
	    xCol: number;
	    yCol: number;
	    warnings: string[];

	    static createFrom(source: any = {}) {
	        return new InspectedSpectrum(source);
	    }

	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.path = source["path"];
	        this.format = source["format"];
	        this.sourceName = source["sourceName"];
	        this.x = source["x"];
	        this.y = source["y"];
	        this.freqGHz = source["freqGHz"];
	        this.detectedUnit = source["detectedUnit"];
	        this.columnCount = source["columnCount"];
	        this.columnNames = source["columnNames"];
	        this.xCol = source["xCol"];
	        this.yCol = source["yCol"];
	        this.warnings = source["warnings"];
	    }
	}
	export class Inspection {
	    counts: odfr.PackCounts;
	    diagnostics: odfr.Diagnostic[];
	    inheritance: any[];
	    variables: odfr.ActiveVariable[];

	    static createFrom(source: any = {}) {
	        return new Inspection(source);
	    }

	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.counts = this.convertValues(source["counts"], odfr.PackCounts);
	        this.diagnostics = this.convertValues(source["diagnostics"], odfr.Diagnostic);
	        this.inheritance = source["inheritance"];
	        this.variables = this.convertValues(source["variables"], odfr.ActiveVariable);
	    }

		convertValues(a: any, classs: any, asMap: boolean = false): any {
		    if (!a) {
		        return a;
		    }
		    if (a.slice && a.map) {
		        return (a as any[]).map(elem => this.convertValues(elem, classs));
		    } else if ("object" === typeof a) {
		        if (asMap) {
		            for (const key of Object.keys(a)) {
		                a[key] = new classs(a[key]);
		            }
		            return a;
		        }
		        return new classs(a);
		    }
		    return a;
		}
	}
	export class JobStatus {
	    jobId: string;
	    dir: string;
	    namPath: string;
	    label: string;
	    mode: string;
	    ranks: number;
	    status: string;
	    startedAt: string;

	    static createFrom(source: any = {}) {
	        return new JobStatus(source);
	    }

	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.jobId = source["jobId"];
	        this.dir = source["dir"];
	        this.namPath = source["namPath"];
	        this.label = source["label"];
	        this.mode = source["mode"];
	        this.ranks = source["ranks"];
	        this.status = source["status"];
	        this.startedAt = source["startedAt"];
	    }
	}
	export class ParamDiff {
	    key: string;
	    label: string;
	    site: number;
	    source: string;
	    a: number;
	    b: number;
	    delta: number;

	    static createFrom(source: any = {}) {
	        return new ParamDiff(source);
	    }

	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.key = source["key"];
	        this.label = source["label"];
	        this.site = source["site"];
	        this.source = source["source"];
	        this.a = source["a"];
	        this.b = source["b"];
	        this.delta = source["delta"];
	    }
	}
	export class RunComparison {
	    labelA: string;
	    labelB: string;
	    sseWA?: number;
	    sseWB?: number;
	    deltaSseW?: number;
	    sseWSpA?: number;
	    sseWSpB?: number;
	    deltaSseWSp?: number;
	    hasDistinctSpectrumLoss: boolean;
	    sseUnwA?: number;
	    sseUnwB?: number;
	    deltaSseUnw?: number;
	    nprmA?: number;
	    nprmB?: number;
	    deltaNprm?: number;
	    nprmSourceA?: string;
	    nprmSourceB?: string;
	    cpuA?: number;
	    cpuB?: number;
	    deltaCpu?: number;
	    fractions: FractionDiff[];
	    hasParComparison: boolean;
	    siteCount: number;
	    paramDiffs: ParamDiff[];
	    issuesA?: string[];
	    issuesB?: string[];
	    conditions?: ConditionsComparison;

	    static createFrom(source: any = {}) {
	        return new RunComparison(source);
	    }

	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.labelA = source["labelA"];
	        this.labelB = source["labelB"];
	        this.sseWA = source["sseWA"];
	        this.sseWB = source["sseWB"];
	        this.deltaSseW = source["deltaSseW"];
	        this.sseWSpA = source["sseWSpA"];
	        this.sseWSpB = source["sseWSpB"];
	        this.deltaSseWSp = source["deltaSseWSp"];
	        this.hasDistinctSpectrumLoss = source["hasDistinctSpectrumLoss"];
	        this.sseUnwA = source["sseUnwA"];
	        this.sseUnwB = source["sseUnwB"];
	        this.deltaSseUnw = source["deltaSseUnw"];
	        this.nprmA = source["nprmA"];
	        this.nprmB = source["nprmB"];
	        this.deltaNprm = source["deltaNprm"];
	        this.nprmSourceA = source["nprmSourceA"];
	        this.nprmSourceB = source["nprmSourceB"];
	        this.cpuA = source["cpuA"];
	        this.cpuB = source["cpuB"];
	        this.deltaCpu = source["deltaCpu"];
	        this.fractions = this.convertValues(source["fractions"], FractionDiff);
	        this.hasParComparison = source["hasParComparison"];
	        this.siteCount = source["siteCount"];
	        this.paramDiffs = this.convertValues(source["paramDiffs"], ParamDiff);
	        this.issuesA = source["issuesA"];
	        this.issuesB = source["issuesB"];
	        this.conditions = this.convertValues(source["conditions"], ConditionsComparison);
	    }

		convertValues(a: any, classs: any, asMap: boolean = false): any {
		    if (!a) {
		        return a;
		    }
		    if (a.slice && a.map) {
		        return (a as any[]).map(elem => this.convertValues(elem, classs));
		    } else if ("object" === typeof a) {
		        if (asMap) {
		            for (const key of Object.keys(a)) {
		                a[key] = new classs(a[key]);
		            }
		            return a;
		        }
		        return new classs(a);
		    }
		    return a;
		}
	}
	export class RunRequest {
	    jobId?: string;
	    dir: string;
	    namPath: string;
	    label: string;
	    expectedRevision?: string;
	    ranks: number;

	    static createFrom(source: any = {}) {
	        return new RunRequest(source);
	    }

	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.jobId = source["jobId"];
	        this.dir = source["dir"];
	        this.namPath = source["namPath"];
	        this.label = source["label"];
	        this.expectedRevision = source["expectedRevision"];
	        this.ranks = source["ranks"];
	    }
	}
	export class SaveDraftRequest {
	    dir: string;
	    namPath: string;
	    modelId?: string;
	    modelingLabel?: string;
	    revision: string;
	    stepCount: number;
	    lastLabel?: string;
	    nam?: odfr.NamFile;
	    tasks: TaskInputs[];

	    static createFrom(source: any = {}) {
	        return new SaveDraftRequest(source);
	    }

	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.dir = source["dir"];
	        this.namPath = source["namPath"];
	        this.modelId = source["modelId"];
	        this.modelingLabel = source["modelingLabel"];
	        this.revision = source["revision"];
	        this.stepCount = source["stepCount"];
	        this.lastLabel = source["lastLabel"];
	        this.nam = this.convertValues(source["nam"], odfr.NamFile);
	        this.tasks = this.convertValues(source["tasks"], TaskInputs);
	    }

		convertValues(a: any, classs: any, asMap: boolean = false): any {
		    if (!a) {
		        return a;
		    }
		    if (a.slice && a.map) {
		        return (a as any[]).map(elem => this.convertValues(elem, classs));
		    } else if ("object" === typeof a) {
		        if (asMap) {
		            for (const key of Object.keys(a)) {
		                a[key] = new classs(a[key]);
		            }
		            return a;
		        }
		        return new classs(a);
		    }
		    return a;
		}
	}
	export class SavePreparedEsrResult {
	    filename: string;
	    backup: string;
	    workspace?: WorkspaceSnapshot;

	    static createFrom(source: any = {}) {
	        return new SavePreparedEsrResult(source);
	    }

	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.filename = source["filename"];
	        this.backup = source["backup"];
	        this.workspace = this.convertValues(source["workspace"], WorkspaceSnapshot);
	    }

		convertValues(a: any, classs: any, asMap: boolean = false): any {
		    if (!a) {
		        return a;
		    }
		    if (a.slice && a.map) {
		        return (a as any[]).map(elem => this.convertValues(elem, classs));
		    } else if ("object" === typeof a) {
		        if (asMap) {
		            for (const key of Object.keys(a)) {
		                a[key] = new classs(a[key]);
		            }
		            return a;
		        }
		        return new classs(a);
		    }
		    return a;
		}
	}
	export class SaveRequest {
	    dir: string;
	    label?: string;
	    nam?: odfr.NamFile;
	    tasks: TaskInputs[];
	    revision: string;

	    static createFrom(source: any = {}) {
	        return new SaveRequest(source);
	    }

	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.dir = source["dir"];
	        this.label = source["label"];
	        this.nam = this.convertValues(source["nam"], odfr.NamFile);
	        this.tasks = this.convertValues(source["tasks"], TaskInputs);
	        this.revision = source["revision"];
	    }

		convertValues(a: any, classs: any, asMap: boolean = false): any {
		    if (!a) {
		        return a;
		    }
		    if (a.slice && a.map) {
		        return (a as any[]).map(elem => this.convertValues(elem, classs));
		    } else if ("object" === typeof a) {
		        if (asMap) {
		            for (const key of Object.keys(a)) {
		                a[key] = new classs(a[key]);
		            }
		            return a;
		        }
		        return new classs(a);
		    }
		    return a;
		}
	}
	export class SeriesCurve {
	    hExp?: number[];
	    sExp?: number[];
	    hMod?: number[];
	    sModTotal?: number[];

	    static createFrom(source: any = {}) {
	        return new SeriesCurve(source);
	    }

	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.hExp = source["hExp"];
	        this.sExp = source["sExp"];
	        this.hMod = source["hMod"];
	        this.sModTotal = source["sModTotal"];
	    }
	}
	export class SeriesSpectrum {
	    index: number;
	    parIn: string;
	    specIn: string;
	    psi?: number;
	    exp?: SeriesCurve;
	    start?: SeriesCurve;
	    finish?: SeriesCurve;
	    sseW?: number;
	    sseUnw?: number;
	    deltaSseW?: number;
	    issues: string[];

	    static createFrom(source: any = {}) {
	        return new SeriesSpectrum(source);
	    }

	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.index = source["index"];
	        this.parIn = source["parIn"];
	        this.specIn = source["specIn"];
	        this.psi = source["psi"];
	        this.exp = this.convertValues(source["exp"], SeriesCurve);
	        this.start = this.convertValues(source["start"], SeriesCurve);
	        this.finish = this.convertValues(source["finish"], SeriesCurve);
	        this.sseW = source["sseW"];
	        this.sseUnw = source["sseUnw"];
	        this.deltaSseW = source["deltaSseW"];
	        this.issues = source["issues"];
	    }

		convertValues(a: any, classs: any, asMap: boolean = false): any {
		    if (!a) {
		        return a;
		    }
		    if (a.slice && a.map) {
		        return (a as any[]).map(elem => this.convertValues(elem, classs));
		    } else if ("object" === typeof a) {
		        if (asMap) {
		            for (const key of Object.keys(a)) {
		                a[key] = new classs(a[key]);
		            }
		            return a;
		        }
		        return new classs(a);
		    }
		    return a;
		}
	}
	export class SeriesView {
	    spectra: SeriesSpectrum[];
	    issues: string[];

	    static createFrom(source: any = {}) {
	        return new SeriesView(source);
	    }

	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.spectra = this.convertValues(source["spectra"], SeriesSpectrum);
	        this.issues = source["issues"];
	    }

		convertValues(a: any, classs: any, asMap: boolean = false): any {
		    if (!a) {
		        return a;
		    }
		    if (a.slice && a.map) {
		        return (a as any[]).map(elem => this.convertValues(elem, classs));
		    } else if ("object" === typeof a) {
		        if (asMap) {
		            for (const key of Object.keys(a)) {
		                a[key] = new classs(a[key]);
		            }
		            return a;
		        }
		        return new classs(a);
		    }
		    return a;
		}
	}
	export class SpectrumView {
	    experiment?: odfr.Spectrum;
	    start?: odfr.Spectrum;
	    finish?: odfr.Spectrum;
	    fieldWindow: number[];
	    naver: number;
	    residualStart: number[];
	    startFractions?: number[];
	    finishFractions?: number[];
	    residualFinish: number[];
	    resultPar?: odfr.ParFile;
	    resultOdf?: odfr.OdfFile;
	    resultOdfIssue?: string;
	    issues: string[];
	    liveFrames?: workspace.SpectrumLiveFrame[];

	    static createFrom(source: any = {}) {
	        return new SpectrumView(source);
	    }

	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.experiment = this.convertValues(source["experiment"], odfr.Spectrum);
	        this.start = this.convertValues(source["start"], odfr.Spectrum);
	        this.finish = this.convertValues(source["finish"], odfr.Spectrum);
	        this.fieldWindow = source["fieldWindow"];
	        this.naver = source["naver"];
	        this.residualStart = source["residualStart"];
	        this.startFractions = source["startFractions"];
	        this.finishFractions = source["finishFractions"];
	        this.residualFinish = source["residualFinish"];
	        this.resultPar = this.convertValues(source["resultPar"], odfr.ParFile);
	        this.resultOdf = this.convertValues(source["resultOdf"], odfr.OdfFile);
	        this.resultOdfIssue = source["resultOdfIssue"];
	        this.issues = source["issues"];
	        this.liveFrames = this.convertValues(source["liveFrames"], workspace.SpectrumLiveFrame);
	    }

		convertValues(a: any, classs: any, asMap: boolean = false): any {
		    if (!a) {
		        return a;
		    }
		    if (a.slice && a.map) {
		        return (a as any[]).map(elem => this.convertValues(elem, classs));
		    } else if ("object" === typeof a) {
		        if (asMap) {
		            for (const key of Object.keys(a)) {
		                a[key] = new classs(a[key]);
		            }
		            return a;
		        }
		        return new classs(a);
		    }
		    return a;
		}
	}
	export class SpectrumViewRequest {
	    dir: string;
	    namPath: string;
	    label: string;
	    task: number;
	    spectrum: number;

	    static createFrom(source: any = {}) {
	        return new SpectrumViewRequest(source);
	    }

	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.dir = source["dir"];
	        this.namPath = source["namPath"];
	        this.label = source["label"];
	        this.task = source["task"];
	        this.spectrum = source["spectrum"];
	    }
	}



}

export namespace config {

	export class BinaryInfo {
	    path: string;
	    exists: boolean;
	    sha256?: string;
	    size?: number;
	    error?: string;

	    static createFrom(source: any = {}) {
	        return new BinaryInfo(source);
	    }

	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.path = source["path"];
	        this.exists = source["exists"];
	        this.sha256 = source["sha256"];
	        this.size = source["size"];
	        this.error = source["error"];
	    }
	}
	export class BuildInfo {
	    version: string;
	    commit: string;
	    commitDirty?: boolean;
	    buildDate?: string;
	    goVersion: string;
	    app: BinaryInfo;
	    serial: BinaryInfo;
	    mpi: BinaryInfo;

	    static createFrom(source: any = {}) {
	        return new BuildInfo(source);
	    }

	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.version = source["version"];
	        this.commit = source["commit"];
	        this.commitDirty = source["commitDirty"];
	        this.buildDate = source["buildDate"];
	        this.goVersion = source["goVersion"];
	        this.app = this.convertValues(source["app"], BinaryInfo);
	        this.serial = this.convertValues(source["serial"], BinaryInfo);
	        this.mpi = this.convertValues(source["mpi"], BinaryInfo);
	    }

		convertValues(a: any, classs: any, asMap: boolean = false): any {
		    if (!a) {
		        return a;
		    }
		    if (a.slice && a.map) {
		        return (a as any[]).map(elem => this.convertValues(elem, classs));
		    } else if ("object" === typeof a) {
		        if (asMap) {
		            for (const key of Object.keys(a)) {
		                a[key] = new classs(a[key]);
		            }
		            return a;
		        }
		        return new classs(a);
		    }
		    return a;
		}
	}
	export class WorkspaceSettings {
	    label: string;
	    namPath: string;
	    ranks: number;

	    static createFrom(source: any = {}) {
	        return new WorkspaceSettings(source);
	    }

	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.label = source["label"];
	        this.namPath = source["namPath"];
	        this.ranks = source["ranks"];
	    }
	}
	export class Settings {
	    serial: string;
	    mpi: string;
	    mpiExec: string;
	    theme: string;
	    language: string;
	    recentFolders: string[];
	    workspaces: Record<string, WorkspaceSettings>;

	    static createFrom(source: any = {}) {
	        return new Settings(source);
	    }

	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.serial = source["serial"];
	        this.mpi = source["mpi"];
	        this.mpiExec = source["mpiExec"];
	        this.theme = source["theme"];
	        this.language = source["language"];
	        this.recentFolders = source["recentFolders"];
	        this.workspaces = this.convertValues(source["workspaces"], WorkspaceSettings, true);
	    }

		convertValues(a: any, classs: any, asMap: boolean = false): any {
		    if (!a) {
		        return a;
		    }
		    if (a.slice && a.map) {
		        return (a as any[]).map(elem => this.convertValues(elem, classs));
		    } else if ("object" === typeof a) {
		        if (asMap) {
		            for (const key of Object.keys(a)) {
		                a[key] = new classs(a[key]);
		            }
		            return a;
		        }
		        return new classs(a);
		    }
		    return a;
		}
	}

}

export namespace main {

	export class FileFilter {
	    displayName: string;
	    pattern: string;

	    static createFrom(source: any = {}) {
	        return new FileFilter(source);
	    }

	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.displayName = source["displayName"];
	        this.pattern = source["pattern"];
	    }
	}

}

export namespace odfr {

	export class ActiveVariable {
	    index: number;
	    spectrum: number;
	    site: number;
	    path: string;
	    label: string;
	    flag: number;
	    sourceFlag: number;
	    generated?: boolean;
	    transform: string;
	    value: number;
	    optimizerValue: number;

	    static createFrom(source: any = {}) {
	        return new ActiveVariable(source);
	    }

	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.index = source["index"];
	        this.spectrum = source["spectrum"];
	        this.site = source["site"];
	        this.path = source["path"];
	        this.label = source["label"];
	        this.flag = source["flag"];
	        this.sourceFlag = source["sourceFlag"];
	        this.generated = source["generated"];
	        this.transform = source["transform"];
	        this.value = source["value"];
	        this.optimizerValue = source["optimizerValue"];
	    }
	}
	export class ParamVal {
	    value: number;
	    flag: number;

	    static createFrom(source: any = {}) {
	        return new ParamVal(source);
	    }

	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.value = source["value"];
	        this.flag = source["flag"];
	    }
	}
	export class AddNucleus {
	    in2: number;
	    aPerp: ParamVal;
	    aPar: ParamVal;
	    eq: number;

	    static createFrom(source: any = {}) {
	        return new AddNucleus(source);
	    }

	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.in2 = source["in2"];
	        this.aPerp = this.convertValues(source["aPerp"], ParamVal);
	        this.aPar = this.convertValues(source["aPar"], ParamVal);
	        this.eq = source["eq"];
	    }

		convertValues(a: any, classs: any, asMap: boolean = false): any {
		    if (!a) {
		        return a;
		    }
		    if (a.slice && a.map) {
		        return (a as any[]).map(elem => this.convertValues(elem, classs));
		    } else if ("object" === typeof a) {
		        if (asMap) {
		            for (const key of Object.keys(a)) {
		                a[key] = new classs(a[key]);
		            }
		            return a;
		        }
		        return new classs(a);
		    }
		    return a;
		}
	}
	export class CorrelationPair {
	    i: number;
	    j: number;
	    r: number;

	    static createFrom(source: any = {}) {
	        return new CorrelationPair(source);
	    }

	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.i = source["i"];
	        this.j = source["j"];
	        this.r = source["r"];
	    }
	}
	export class CovarianceSummary {
	    nl2Status?: string;
	    nprm: number;
	    sseW: number;
	    sseUnw: number;
	    cpuSeconds?: number;
	    values: number[];
	    sigmas: number[];
	    strongCorrelations: CorrelationPair[];

	    static createFrom(source: any = {}) {
	        return new CovarianceSummary(source);
	    }

	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.nl2Status = source["nl2Status"];
	        this.nprm = source["nprm"];
	        this.sseW = source["sseW"];
	        this.sseUnw = source["sseUnw"];
	        this.cpuSeconds = source["cpuSeconds"];
	        this.values = source["values"];
	        this.sigmas = source["sigmas"];
	        this.strongCorrelations = this.convertValues(source["strongCorrelations"], CorrelationPair);
	    }

		convertValues(a: any, classs: any, asMap: boolean = false): any {
		    if (!a) {
		        return a;
		    }
		    if (a.slice && a.map) {
		        return (a as any[]).map(elem => this.convertValues(elem, classs));
		    } else if ("object" === typeof a) {
		        if (asMap) {
		            for (const key of Object.keys(a)) {
		                a[key] = new classs(a[key]);
		            }
		            return a;
		        }
		        return new classs(a);
		    }
		    return a;
		}
	}
	export class Diagnostic {
	    severity: string;
	    path: string;
	    message: string;

	    static createFrom(source: any = {}) {
	        return new Diagnostic(source);
	    }

	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.severity = source["severity"];
	        this.path = source["path"];
	        this.message = source["message"];
	    }
	}
	export class EsrPrepOptions {
	    fieldUnit: string;
	    cropMin?: number;
	    cropMax?: number;
	    invert: boolean;
	    baselineOrder: number;
	    wingPercent: number;
	    sgWindow: number;

	    static createFrom(source: any = {}) {
	        return new EsrPrepOptions(source);
	    }

	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.fieldUnit = source["fieldUnit"];
	        this.cropMin = source["cropMin"];
	        this.cropMax = source["cropMax"];
	        this.invert = source["invert"];
	        this.baselineOrder = source["baselineOrder"];
	        this.wingPercent = source["wingPercent"];
	        this.sgWindow = source["sgWindow"];
	    }
	}
	export class NamSpectrum {
	    parIn: string;
	    parOut: string;
	    specIn: string;
	    specOut: string;
	    odfType: number;

	    static createFrom(source: any = {}) {
	        return new NamSpectrum(source);
	    }

	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.parIn = source["parIn"];
	        this.parOut = source["parOut"];
	        this.specIn = source["specIn"];
	        this.specOut = source["specOut"];
	        this.odfType = source["odfType"];
	    }
	}
	export class NamTask {
	    index: number;
	    odfIn: string;
	    odfOut: string;
	    spectra: NamSpectrum[];

	    static createFrom(source: any = {}) {
	        return new NamTask(source);
	    }

	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.index = source["index"];
	        this.odfIn = source["odfIn"];
	        this.odfOut = source["odfOut"];
	        this.spectra = this.convertValues(source["spectra"], NamSpectrum);
	    }

		convertValues(a: any, classs: any, asMap: boolean = false): any {
		    if (!a) {
		        return a;
		    }
		    if (a.slice && a.map) {
		        return (a as any[]).map(elem => this.convertValues(elem, classs));
		    } else if ("object" === typeof a) {
		        if (asMap) {
		            for (const key of Object.keys(a)) {
		                a[key] = new classs(a[key]);
		            }
		            return a;
		        }
		        return new classs(a);
		    }
		    return a;
		}
	}
	export class NamFile {
	    path: string;
	    tasks: NamTask[];
	    encoding?: string;
	    raw?: string;
	    source?: number[];

	    static createFrom(source: any = {}) {
	        return new NamFile(source);
	    }

	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.path = source["path"];
	        this.tasks = this.convertValues(source["tasks"], NamTask);
	        this.encoding = source["encoding"];
	        this.raw = source["raw"];
	        this.source = source["source"];
	    }

		convertValues(a: any, classs: any, asMap: boolean = false): any {
		    if (!a) {
		        return a;
		    }
		    if (a.slice && a.map) {
		        return (a as any[]).map(elem => this.convertValues(elem, classs));
		    } else if ("object" === typeof a) {
		        if (asMap) {
		            for (const key of Object.keys(a)) {
		                a[key] = new classs(a[key]);
		            }
		            return a;
		        }
		        return new classs(a);
		    }
		    return a;
		}
	}


	export class ODFDistribution {
	    mode: string;
	    axial: boolean;
	    potentialKind?: string;
	    alpha: number[];
	    beta: number[];
	    values: number[][];
	    s2: number;
	    s4: number;
	    momentsDefined: boolean;
	    meanNormalized: boolean;
	    negativeFraction: number;

	    static createFrom(source: any = {}) {
	        return new ODFDistribution(source);
	    }

	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.mode = source["mode"];
	        this.axial = source["axial"];
	        this.potentialKind = source["potentialKind"];
	        this.alpha = source["alpha"];
	        this.beta = source["beta"];
	        this.values = source["values"];
	        this.s2 = source["s2"];
	        this.s4 = source["s4"];
	        this.momentsDefined = source["momentsDefined"];
	        this.meanNormalized = source["meanNormalized"];
	        this.negativeFraction = source["negativeFraction"];
	    }
	}
	export class OdfRow {
	    rank: number;
	    coefficients: ParamVal[];

	    static createFrom(source: any = {}) {
	        return new OdfRow(source);
	    }

	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.rank = source["rank"];
	        this.coefficients = this.convertValues(source["coefficients"], ParamVal);
	    }

		convertValues(a: any, classs: any, asMap: boolean = false): any {
		    if (!a) {
		        return a;
		    }
		    if (a.slice && a.map) {
		        return (a as any[]).map(elem => this.convertValues(elem, classs));
		    } else if ("object" === typeof a) {
		        if (asMap) {
		            for (const key of Object.keys(a)) {
		                a[key] = new classs(a[key]);
		            }
		            return a;
		        }
		        return new classs(a);
		    }
		    return a;
		}
	}
	export class OdfSite {
	    jmx: number;
	    keyOdf: number;
	    rows: OdfRow[];

	    static createFrom(source: any = {}) {
	        return new OdfSite(source);
	    }

	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.jmx = source["jmx"];
	        this.keyOdf = source["keyOdf"];
	        this.rows = this.convertValues(source["rows"], OdfRow);
	    }

		convertValues(a: any, classs: any, asMap: boolean = false): any {
		    if (!a) {
		        return a;
		    }
		    if (a.slice && a.map) {
		        return (a as any[]).map(elem => this.convertValues(elem, classs));
		    } else if ("object" === typeof a) {
		        if (asMap) {
		            for (const key of Object.keys(a)) {
		                a[key] = new classs(a[key]);
		            }
		            return a;
		        }
		        return new classs(a);
		    }
		    return a;
		}
	}
	export class OdfFile {
	    path: string;
	    control: number;
	    penFlg: number;
	    penLev: number;
	    knet: number;
	    odfType: number;
	    sites: OdfSite[];
	    raw?: string;
	    source?: number[];
	    sourceOdfType?: number;
	    sourceSiteCount?: number;

	    static createFrom(source: any = {}) {
	        return new OdfFile(source);
	    }

	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.path = source["path"];
	        this.control = source["control"];
	        this.penFlg = source["penFlg"];
	        this.penLev = source["penLev"];
	        this.knet = source["knet"];
	        this.odfType = source["odfType"];
	        this.sites = this.convertValues(source["sites"], OdfSite);
	        this.raw = source["raw"];
	        this.source = source["source"];
	        this.sourceOdfType = source["sourceOdfType"];
	        this.sourceSiteCount = source["sourceSiteCount"];
	    }

		convertValues(a: any, classs: any, asMap: boolean = false): any {
		    if (!a) {
		        return a;
		    }
		    if (a.slice && a.map) {
		        return (a as any[]).map(elem => this.convertValues(elem, classs));
		    } else if ("object" === typeof a) {
		        if (asMap) {
		            for (const key of Object.keys(a)) {
		                a[key] = new classs(a[key]);
		            }
		            return a;
		        }
		        return new classs(a);
		    }
		    return a;
		}
	}


	export class PackCounts {
	    fileNprm: number[];
	    effectiveFileNprm: number[];
	    nprm4: number;
	    jVar: number;
	    dependent: number;

	    static createFrom(source: any = {}) {
	        return new PackCounts(source);
	    }

	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.fileNprm = source["fileNprm"];
	        this.effectiveFileNprm = source["effectiveFileNprm"];
	        this.nprm4 = source["nprm4"];
	        this.jVar = source["jVar"];
	        this.dependent = source["dependent"];
	    }
	}
	export class SiteParams {
	    siteType: number;
	    in2: number;
	    gamman: number;
	    nort: number;
	    keyLib: number;
	    ipdf: number;
	    ipt: number;
	    itw: number;
	    ist: number;
	    cgtol: number;
	    nstep: number;
	    basis: number[];
	    nonBrownian: number[];
	    shift: ParamVal;
	    phase: ParamVal;
	    content: ParamVal;
	    gib0: ParamVal;
	    gib2: ParamVal;
	    gibX: ParamVal;
	    lbg: ParamVal;
	    w: ParamVal[];
	    lbl: ParamVal;
	    g: ParamVal[];
	    a: ParamVal[];
	    magTilt: ParamVal[];
	    d: ParamVal[];
	    diffTilt: ParamVal[];
	    pm: ParamVal[];
	    jumps: ParamVal[];
	    pot1: ParamVal[];
	    pot2: ParamVal[];
	    lib1: ParamVal[];
	    lib2: ParamVal[];
	    angles: ParamVal[];
	    addNuclei: AddNucleus[];

	    static createFrom(source: any = {}) {
	        return new SiteParams(source);
	    }

	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.siteType = source["siteType"];
	        this.in2 = source["in2"];
	        this.gamman = source["gamman"];
	        this.nort = source["nort"];
	        this.keyLib = source["keyLib"];
	        this.ipdf = source["ipdf"];
	        this.ipt = source["ipt"];
	        this.itw = source["itw"];
	        this.ist = source["ist"];
	        this.cgtol = source["cgtol"];
	        this.nstep = source["nstep"];
	        this.basis = source["basis"];
	        this.nonBrownian = source["nonBrownian"];
	        this.shift = this.convertValues(source["shift"], ParamVal);
	        this.phase = this.convertValues(source["phase"], ParamVal);
	        this.content = this.convertValues(source["content"], ParamVal);
	        this.gib0 = this.convertValues(source["gib0"], ParamVal);
	        this.gib2 = this.convertValues(source["gib2"], ParamVal);
	        this.gibX = this.convertValues(source["gibX"], ParamVal);
	        this.lbg = this.convertValues(source["lbg"], ParamVal);
	        this.w = this.convertValues(source["w"], ParamVal);
	        this.lbl = this.convertValues(source["lbl"], ParamVal);
	        this.g = this.convertValues(source["g"], ParamVal);
	        this.a = this.convertValues(source["a"], ParamVal);
	        this.magTilt = this.convertValues(source["magTilt"], ParamVal);
	        this.d = this.convertValues(source["d"], ParamVal);
	        this.diffTilt = this.convertValues(source["diffTilt"], ParamVal);
	        this.pm = this.convertValues(source["pm"], ParamVal);
	        this.jumps = this.convertValues(source["jumps"], ParamVal);
	        this.pot1 = this.convertValues(source["pot1"], ParamVal);
	        this.pot2 = this.convertValues(source["pot2"], ParamVal);
	        this.lib1 = this.convertValues(source["lib1"], ParamVal);
	        this.lib2 = this.convertValues(source["lib2"], ParamVal);
	        this.angles = this.convertValues(source["angles"], ParamVal);
	        this.addNuclei = this.convertValues(source["addNuclei"], AddNucleus);
	    }

		convertValues(a: any, classs: any, asMap: boolean = false): any {
		    if (!a) {
		        return a;
		    }
		    if (a.slice && a.map) {
		        return (a as any[]).map(elem => this.convertValues(elem, classs));
		    } else if ("object" === typeof a) {
		        if (asMap) {
		            for (const key of Object.keys(a)) {
		                a[key] = new classs(a[key]);
		            }
		            return a;
		        }
		        return new classs(a);
		    }
		    return a;
		}
	}
	export class ParFile {
	    path: string;
	    kcontrol: number;
	    keyIparm: number;
	    keyCov: number;
	    fileNprm: number;
	    nfld: number;
	    naver: number;
	    keySpExp: number;
	    keySpCalc: number;
	    shiftExp: number;
	    rmsn: number;
	    iwflag: number;
	    b0: number;
	    fieldI: number;
	    fieldF: number;
	    xtol: number;
	    ftol: number;
	    gtol: number;
	    sites: SiteParams[];
	    raw?: string;
	    source?: number[];

	    static createFrom(source: any = {}) {
	        return new ParFile(source);
	    }

	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.path = source["path"];
	        this.kcontrol = source["kcontrol"];
	        this.keyIparm = source["keyIparm"];
	        this.keyCov = source["keyCov"];
	        this.fileNprm = source["fileNprm"];
	        this.nfld = source["nfld"];
	        this.naver = source["naver"];
	        this.keySpExp = source["keySpExp"];
	        this.keySpCalc = source["keySpCalc"];
	        this.shiftExp = source["shiftExp"];
	        this.rmsn = source["rmsn"];
	        this.iwflag = source["iwflag"];
	        this.b0 = source["b0"];
	        this.fieldI = source["fieldI"];
	        this.fieldF = source["fieldF"];
	        this.xtol = source["xtol"];
	        this.ftol = source["ftol"];
	        this.gtol = source["gtol"];
	        this.sites = this.convertValues(source["sites"], SiteParams);
	        this.raw = source["raw"];
	        this.source = source["source"];
	    }

		convertValues(a: any, classs: any, asMap: boolean = false): any {
		    if (!a) {
		        return a;
		    }
		    if (a.slice && a.map) {
		        return (a as any[]).map(elem => this.convertValues(elem, classs));
		    } else if ("object" === typeof a) {
		        if (asMap) {
		            for (const key of Object.keys(a)) {
		                a[key] = new classs(a[key]);
		            }
		            return a;
		        }
		        return new classs(a);
		    }
		    return a;
		}
	}


	export class Spectrum {
	    path: string;
	    spectrumIndex: number;
	    hExp: number[];
	    sExp: number[];
	    hMod: number[];
	    sModTotal: number[];
	    components: number[][];
	    metadata: Record<string, any>;

	    static createFrom(source: any = {}) {
	        return new Spectrum(source);
	    }

	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.path = source["path"];
	        this.spectrumIndex = source["spectrumIndex"];
	        this.hExp = source["hExp"];
	        this.sExp = source["sExp"];
	        this.hMod = source["hMod"];
	        this.sModTotal = source["sModTotal"];
	        this.components = source["components"];
	        this.metadata = source["metadata"];
	    }
	}

}

export namespace workspace {

	export class BlankWorkspaceRequest {
	    dir: string;
	    preset: string;
	    b0?: number;
	    freqGHz?: number;

	    static createFrom(source: any = {}) {
	        return new BlankWorkspaceRequest(source);
	    }

	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.dir = source["dir"];
	        this.preset = source["preset"];
	        this.b0 = source["b0"];
	        this.freqGHz = source["freqGHz"];
	    }
	}
	export class BuildNamRequest {
	    dir: string;
	    namFilename: string;
	    overwriteNam: boolean;
	    createBackup: boolean;
	    nam: odfr.NamFile;
	    parSourceMode: string;
	    parPreset: string;
	    parTemplatePath: string;
	    parSources?: Record<string, string>;
	    odfTemplatePath: string;

	    static createFrom(source: any = {}) {
	        return new BuildNamRequest(source);
	    }

	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.dir = source["dir"];
	        this.namFilename = source["namFilename"];
	        this.overwriteNam = source["overwriteNam"];
	        this.createBackup = source["createBackup"];
	        this.nam = this.convertValues(source["nam"], odfr.NamFile);
	        this.parSourceMode = source["parSourceMode"];
	        this.parPreset = source["parPreset"];
	        this.parTemplatePath = source["parTemplatePath"];
	        this.parSources = source["parSources"];
	        this.odfTemplatePath = source["odfTemplatePath"];
	    }

		convertValues(a: any, classs: any, asMap: boolean = false): any {
		    if (!a) {
		        return a;
		    }
		    if (a.slice && a.map) {
		        return (a as any[]).map(elem => this.convertValues(elem, classs));
		    } else if ("object" === typeof a) {
		        if (asMap) {
		            for (const key of Object.keys(a)) {
		                a[key] = new classs(a[key]);
		            }
		            return a;
		        }
		        return new classs(a);
		    }
		    return a;
		}
	}
	export class CreateRequest {
	    dir: string;
	    nam: odfr.NamFile;

	    static createFrom(source: any = {}) {
	        return new CreateRequest(source);
	    }

	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.dir = source["dir"];
	        this.nam = this.convertValues(source["nam"], odfr.NamFile);
	    }

		convertValues(a: any, classs: any, asMap: boolean = false): any {
		    if (!a) {
		        return a;
		    }
		    if (a.slice && a.map) {
		        return (a as any[]).map(elem => this.convertValues(elem, classs));
		    } else if ("object" === typeof a) {
		        if (asMap) {
		            for (const key of Object.keys(a)) {
		                a[key] = new classs(a[key]);
		            }
		            return a;
		        }
		        return new classs(a);
		    }
		    return a;
		}
	}
	export class SynthesisDistortions {
	    noiseMode: string;
	    noiseSNR: number;
	    noiseSigma: number;
	    seed: string;
	    baselineC0: number;
	    baselineC1: number;
	    baselineC2: number;

	    static createFrom(source: any = {}) {
	        return new SynthesisDistortions(source);
	    }

	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.noiseMode = source["noiseMode"];
	        this.noiseSNR = source["noiseSNR"];
	        this.noiseSigma = source["noiseSigma"];
	        this.seed = source["seed"];
	        this.baselineC0 = source["baselineC0"];
	        this.baselineC1 = source["baselineC1"];
	        this.baselineC2 = source["baselineC2"];
	    }
	}
	export class ExportSyntheticRequest {
	    dir: string;
	    namPath: string;
	    task: number;
	    spectrum: number;
	    par: odfr.ParFile;
	    freqGHz?: number;
	    hMod: number[];
	    sModTotal: number[];
	    distortions: SynthesisDistortions;
	    targetMode: string;
	    subdirName: string;
	    newFilename: string;
	    starterMode: string;

	    static createFrom(source: any = {}) {
	        return new ExportSyntheticRequest(source);
	    }

	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.dir = source["dir"];
	        this.namPath = source["namPath"];
	        this.task = source["task"];
	        this.spectrum = source["spectrum"];
	        this.par = this.convertValues(source["par"], odfr.ParFile);
	        this.freqGHz = source["freqGHz"];
	        this.hMod = source["hMod"];
	        this.sModTotal = source["sModTotal"];
	        this.distortions = this.convertValues(source["distortions"], SynthesisDistortions);
	        this.targetMode = source["targetMode"];
	        this.subdirName = source["subdirName"];
	        this.newFilename = source["newFilename"];
	        this.starterMode = source["starterMode"];
	    }

		convertValues(a: any, classs: any, asMap: boolean = false): any {
		    if (!a) {
		        return a;
		    }
		    if (a.slice && a.map) {
		        return (a as any[]).map(elem => this.convertValues(elem, classs));
		    } else if ("object" === typeof a) {
		        if (asMap) {
		            for (const key of Object.keys(a)) {
		                a[key] = new classs(a[key]);
		            }
		            return a;
		        }
		        return new classs(a);
		    }
		    return a;
		}
	}
	export class FileStatus {
	    task: number;
	    spectrum: number;
	    role: string;
	    path: string;
	    exists: boolean;

	    static createFrom(source: any = {}) {
	        return new FileStatus(source);
	    }

	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.task = source["task"];
	        this.spectrum = source["spectrum"];
	        this.role = source["role"];
	        this.path = source["path"];
	        this.exists = source["exists"];
	    }
	}
	export class InitScan {
	    dir: string;
	    spectra: string[];
	    pars: string[];
	    odfs: string[];
	    weights: string[];
	    draft?: odfr.NamFile;

	    static createFrom(source: any = {}) {
	        return new InitScan(source);
	    }

	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.dir = source["dir"];
	        this.spectra = source["spectra"];
	        this.pars = source["pars"];
	        this.odfs = source["odfs"];
	        this.weights = source["weights"];
	        this.draft = this.convertValues(source["draft"], odfr.NamFile);
	    }

		convertValues(a: any, classs: any, asMap: boolean = false): any {
		    if (!a) {
		        return a;
		    }
		    if (a.slice && a.map) {
		        return (a as any[]).map(elem => this.convertValues(elem, classs));
		    } else if ("object" === typeof a) {
		        if (asMap) {
		            for (const key of Object.keys(a)) {
		                a[key] = new classs(a[key]);
		            }
		            return a;
		        }
		        return new classs(a);
		    }
		    return a;
		}
	}
	export class LossPoint {
	    iter: number;
	    sseW: number;
	    sseUnw?: number;
	    sampled?: boolean;

	    static createFrom(source: any = {}) {
	        return new LossPoint(source);
	    }

	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.iter = source["iter"];
	        this.sseW = source["sseW"];
	        this.sseUnw = source["sseUnw"];
	        this.sampled = source["sampled"];
	    }
	}
	export class ModelingOrigin {
	    kind: string;
	    sourceLabel?: string;
	    sourceTask?: number;
	    createdAt: string;

	    static createFrom(source: any = {}) {
	        return new ModelingOrigin(source);
	    }

	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.kind = source["kind"];
	        this.sourceLabel = source["sourceLabel"];
	        this.sourceTask = source["sourceTask"];
	        this.createdAt = source["createdAt"];
	    }
	}
	export class RunManifest {
	    version: number;
	    jobId: string;
	    task: number;
	    label: string;
	    mode: string;
	    startedAt: string;
	    finishedAt: string;
	    status: string;
	    exitCode: number;
	    ranks: number;
	    solverPath: string;
	    solverSha256: string;
	    fieldWindow?: number[];
	    weightFlag?: number;
	    rmsn?: number[];
	    weightSha256?: string;
	    weightFile?: string;
	    weightHashes?: Record<string, string>;
	    inputHashes: Record<string, string>;
	    odfTypes: number[];

	    static createFrom(source: any = {}) {
	        return new RunManifest(source);
	    }

	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.version = source["version"];
	        this.jobId = source["jobId"];
	        this.task = source["task"];
	        this.label = source["label"];
	        this.mode = source["mode"];
	        this.startedAt = source["startedAt"];
	        this.finishedAt = source["finishedAt"];
	        this.status = source["status"];
	        this.exitCode = source["exitCode"];
	        this.ranks = source["ranks"];
	        this.solverPath = source["solverPath"];
	        this.solverSha256 = source["solverSha256"];
	        this.fieldWindow = source["fieldWindow"];
	        this.weightFlag = source["weightFlag"];
	        this.rmsn = source["rmsn"];
	        this.weightSha256 = source["weightSha256"];
	        this.weightFile = source["weightFile"];
	        this.weightHashes = source["weightHashes"];
	        this.inputHashes = source["inputHashes"];
	        this.odfTypes = source["odfTypes"];
	    }
	}
	export class RunSummary {
	    solverMode?: string;
	    solverStatus?: string;
	    label: string;
	    modelId?: string;
	    managed?: boolean;
	    legacy?: boolean;
	    origin?: ModelingOrigin;
	    startStale?: boolean;
	    hasStart: boolean;
	    hasFinish: boolean;
	    hasResultPar: boolean;
	    hasResultOdf: boolean;
	    startSSEW?: number;
	    finishSSEW?: number;
	    finishSSEUnw?: number;
	    deltaSSEW?: number;
	    modifiedAt: string;
	    hasCovariance: boolean;
	    cpuSeconds?: number;

	    static createFrom(source: any = {}) {
	        return new RunSummary(source);
	    }

	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.solverMode = source["solverMode"];
	        this.solverStatus = source["solverStatus"];
	        this.label = source["label"];
	        this.modelId = source["modelId"];
	        this.managed = source["managed"];
	        this.legacy = source["legacy"];
	        this.origin = this.convertValues(source["origin"], ModelingOrigin);
	        this.startStale = source["startStale"];
	        this.hasStart = source["hasStart"];
	        this.hasFinish = source["hasFinish"];
	        this.hasResultPar = source["hasResultPar"];
	        this.hasResultOdf = source["hasResultOdf"];
	        this.startSSEW = source["startSSEW"];
	        this.finishSSEW = source["finishSSEW"];
	        this.finishSSEUnw = source["finishSSEUnw"];
	        this.deltaSSEW = source["deltaSSEW"];
	        this.modifiedAt = source["modifiedAt"];
	        this.hasCovariance = source["hasCovariance"];
	        this.cpuSeconds = source["cpuSeconds"];
	    }

		convertValues(a: any, classs: any, asMap: boolean = false): any {
		    if (!a) {
		        return a;
		    }
		    if (a.slice && a.map) {
		        return (a as any[]).map(elem => this.convertValues(elem, classs));
		    } else if ("object" === typeof a) {
		        if (asMap) {
		            for (const key of Object.keys(a)) {
		                a[key] = new classs(a[key]);
		            }
		            return a;
		        }
		        return new classs(a);
		    }
		    return a;
		}
	}
	export class RunResultSnapshot {
	    summary: RunSummary;
	    resultPars: odfr.ParFile[];
	    resultOdf?: odfr.OdfFile;
	    variables: odfr.ActiveVariable[];
	    covariance?: odfr.CovarianceSummary;
	    lossHistory: LossPoint[];
	    issues: string[];

	    static createFrom(source: any = {}) {
	        return new RunResultSnapshot(source);
	    }

	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.summary = this.convertValues(source["summary"], RunSummary);
	        this.resultPars = this.convertValues(source["resultPars"], odfr.ParFile);
	        this.resultOdf = this.convertValues(source["resultOdf"], odfr.OdfFile);
	        this.variables = this.convertValues(source["variables"], odfr.ActiveVariable);
	        this.covariance = this.convertValues(source["covariance"], odfr.CovarianceSummary);
	        this.lossHistory = this.convertValues(source["lossHistory"], LossPoint);
	        this.issues = source["issues"];
	    }

		convertValues(a: any, classs: any, asMap: boolean = false): any {
		    if (!a) {
		        return a;
		    }
		    if (a.slice && a.map) {
		        return (a as any[]).map(elem => this.convertValues(elem, classs));
		    } else if ("object" === typeof a) {
		        if (asMap) {
		            for (const key of Object.keys(a)) {
		                a[key] = new classs(a[key]);
		            }
		            return a;
		        }
		        return new classs(a);
		    }
		    return a;
		}
	}

	export class SavePreparedEsrRequest {
	    dir: string;
	    namPath: string;
	    task: number;
	    spectrum: number;
	    sourcePath: string;
	    xCol: number;
	    yCol: number;
	    options: odfr.EsrPrepOptions;
	    freqGHz: number;
	    saveMode: string;
	    newFilename: string;
	    attachToNam: boolean;

	    static createFrom(source: any = {}) {
	        return new SavePreparedEsrRequest(source);
	    }

	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.dir = source["dir"];
	        this.namPath = source["namPath"];
	        this.task = source["task"];
	        this.spectrum = source["spectrum"];
	        this.sourcePath = source["sourcePath"];
	        this.xCol = source["xCol"];
	        this.yCol = source["yCol"];
	        this.options = this.convertValues(source["options"], odfr.EsrPrepOptions);
	        this.freqGHz = source["freqGHz"];
	        this.saveMode = source["saveMode"];
	        this.newFilename = source["newFilename"];
	        this.attachToNam = source["attachToNam"];
	    }

		convertValues(a: any, classs: any, asMap: boolean = false): any {
		    if (!a) {
		        return a;
		    }
		    if (a.slice && a.map) {
		        return (a as any[]).map(elem => this.convertValues(elem, classs));
		    } else if ("object" === typeof a) {
		        if (asMap) {
		            for (const key of Object.keys(a)) {
		                a[key] = new classs(a[key]);
		            }
		            return a;
		        }
		        return new classs(a);
		    }
		    return a;
		}
	}
	export class SpectrumLiveFrame {
	    iteration: number;
	    evaluations: number;
	    hMod: number[];
	    sModTotal: number[];

	    static createFrom(source: any = {}) {
	        return new SpectrumLiveFrame(source);
	    }

	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.iteration = source["iteration"];
	        this.evaluations = source["evaluations"];
	        this.hMod = source["hMod"];
	        this.sModTotal = source["sModTotal"];
	    }
	}
	export class StarterParRequest {
	    dir: string;
	    preset: string;

	    static createFrom(source: any = {}) {
	        return new StarterParRequest(source);
	    }

	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.dir = source["dir"];
	        this.preset = source["preset"];
	    }
	}

	export class SynthesisMeta {
	    freqGHz?: number;
	    distortions: SynthesisDistortions;

	    static createFrom(source: any = {}) {
	        return new SynthesisMeta(source);
	    }

	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.freqGHz = source["freqGHz"];
	        this.distortions = this.convertValues(source["distortions"], SynthesisDistortions);
	    }

		convertValues(a: any, classs: any, asMap: boolean = false): any {
		    if (!a) {
		        return a;
		    }
		    if (a.slice && a.map) {
		        return (a as any[]).map(elem => this.convertValues(elem, classs));
		    } else if ("object" === typeof a) {
		        if (asMap) {
		            for (const key of Object.keys(a)) {
		                a[key] = new classs(a[key]);
		            }
		            return a;
		        }
		        return new classs(a);
		    }
		    return a;
		}
	}
	export class SynthesisState {
	    par?: odfr.ParFile;
	    meta?: SynthesisMeta;

	    static createFrom(source: any = {}) {
	        return new SynthesisState(source);
	    }

	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.par = this.convertValues(source["par"], odfr.ParFile);
	        this.meta = this.convertValues(source["meta"], SynthesisMeta);
	    }

		convertValues(a: any, classs: any, asMap: boolean = false): any {
		    if (!a) {
		        return a;
		    }
		    if (a.slice && a.map) {
		        return (a as any[]).map(elem => this.convertValues(elem, classs));
		    } else if ("object" === typeof a) {
		        if (asMap) {
		            for (const key of Object.keys(a)) {
		                a[key] = new classs(a[key]);
		            }
		            return a;
		        }
		        return new classs(a);
		    }
		    return a;
		}
	}
	export class SynthesizeRequest {
	    par: odfr.ParFile;
	    freqGHz?: number;

	    static createFrom(source: any = {}) {
	        return new SynthesizeRequest(source);
	    }

	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.par = this.convertValues(source["par"], odfr.ParFile);
	        this.freqGHz = source["freqGHz"];
	    }

		convertValues(a: any, classs: any, asMap: boolean = false): any {
		    if (!a) {
		        return a;
		    }
		    if (a.slice && a.map) {
		        return (a as any[]).map(elem => this.convertValues(elem, classs));
		    } else if ("object" === typeof a) {
		        if (asMap) {
		            for (const key of Object.keys(a)) {
		                a[key] = new classs(a[key]);
		            }
		            return a;
		        }
		        return new classs(a);
		    }
		    return a;
		}
	}
	export class SynthesizeResult {
	    hMod: number[];
	    sModTotal: number[];
	    components: number[][];
	    elapsedMs: number;

	    static createFrom(source: any = {}) {
	        return new SynthesizeResult(source);
	    }

	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.hMod = source["hMod"];
	        this.sModTotal = source["sModTotal"];
	        this.components = source["components"];
	        this.elapsedMs = source["elapsedMs"];
	    }
	}
	export class WeightState {
	    path: string;
	    exists: boolean;
	    expectedPoints: number;
	    actualPoints: number;
	    valid: boolean;
	    spectra: number[][];
	    issues: string[];

	    static createFrom(source: any = {}) {
	        return new WeightState(source);
	    }

	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.path = source["path"];
	        this.exists = source["exists"];
	        this.expectedPoints = source["expectedPoints"];
	        this.actualPoints = source["actualPoints"];
	        this.valid = source["valid"];
	        this.spectra = source["spectra"];
	        this.issues = source["issues"];
	    }
	}

}
