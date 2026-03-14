import { BaseMiddleware } from './base.js';
import { HookPayloads } from './types.js';
import { readdirSync, existsSync, readFileSync } from 'fs';
import { join, resolve } from 'path';

/**
 * Discovered tool information
 */
export interface DiscoveredTools {
  node?: string;
  npm?: string;
  yarn?: string;
  pnpm?: string;
  python?: string;
  python3?: string;
  docker?: boolean;
  git?: boolean;
  typescript?: boolean;
}

/**
 * Discovered project files
 */
export interface ProjectFiles {
  packageJson?: {
    name?: string;
    version?: string;
    scripts?: Record<string, string>;
    dependencies?: Record<string, string>;
    devDependencies?: Record<string, string>;
  };
  tsconfig?: {
    compilerOptions?: Record<string, unknown>;
  };
  readme?: string;
  dockerfile?: boolean;
  dockerCompose?: boolean;
  gitignore?: boolean;
}

/**
 * Local context information
 */
export interface LocalContext {
  cwd: string;
  directoryStructure: string[];
  tools: DiscoveredTools;
  files: ProjectFiles;
  parentDirs: string[];
  childDirs: string[];
}

/**
 * Middleware that discovers and injects local environment context
 */
export class LocalContextMiddleware extends BaseMiddleware {
  constructor() {
    super('LocalContext', 10); // High priority (runs early)
  }

  async onAgentStart(payload: HookPayloads['onAgentStart']): Promise<void> {
    const context = await this.discoverContext();
    
    // Store context in agent context
    payload.context.data.set('localContext', context);
    
    console.log(`📁 Discovered ${context.directoryStructure.length} directories`);
    console.log(`🔧 Tools: ${Object.keys(context.tools).filter(k => context.tools[k as keyof DiscoveredTools]).join(', ') || 'none'}`);
  }

  /**
   * Discover local context
   */
  private async discoverContext(): Promise<LocalContext> {
    const cwd = process.cwd();
    
    return {
      cwd,
      directoryStructure: this.getDirectoryStructure(cwd),
      tools: await this.discoverTools(),
      files: this.discoverProjectFiles(cwd),
      parentDirs: this.getParentDirectories(cwd),
      childDirs: this.getChildDirectories(cwd),
    };
  }

  /**
   * Get directory structure (limited depth)
   */
  private getDirectoryStructure(root: string, depth = 2): string[] {
    const structure: string[] = [];
    
    try {
      const entries = readdirSync(root, { withFileTypes: true });
      
      for (const entry of entries) {
        if (entry.isDirectory() && !entry.name.startsWith('.') && !entry.name.startsWith('node_modules')) {
          structure.push(entry.name);
          
          if (depth > 0) {
            const subEntries = this.getDirectoryStructure(
              join(root, entry.name),
              depth - 1
            );
            structure.push(...subEntries.map(e => `${entry.name}/${e}`));
          }
        }
      }
    } catch {
      // Ignore permission errors
    }
    
    return structure.sort();
  }

  /**
   * Discover available tools
   */
  private async discoverTools(): Promise<DiscoveredTools> {
    const tools: DiscoveredTools = {};
    
    // Check for Node.js
    try {
      const nodeVersion = this.execCommand('node --version');
      if (nodeVersion) tools.node = nodeVersion.trim();
    } catch {
      // Not found
    }
    
    // Check for npm
    try {
      const npmVersion = this.execCommand('npm --version');
      if (npmVersion) tools.npm = npmVersion.trim();
    } catch {
      // Not found
    }
    
    // Check for yarn
    try {
      const yarnVersion = this.execCommand('yarn --version');
      if (yarnVersion) tools.yarn = yarnVersion.trim();
    } catch {
      // Not found
    }
    
    // Check for pnpm
    try {
      const pnpmVersion = this.execCommand('pnpm --version');
      if (pnpmVersion) tools.pnpm = pnpmVersion.trim();
    } catch {
      // Not found
    }
    
    // Check for Python
    try {
      const pythonVersion = this.execCommand('python --version');
      if (pythonVersion) tools.python = pythonVersion.trim();
    } catch {
      try {
        const python3Version = this.execCommand('python3 --version');
        if (python3Version) tools.python3 = python3Version.trim();
      } catch {
        // Not found
      }
    }
    
    // Check for Docker
    try {
      this.execCommand('docker --version');
      tools.docker = true;
    } catch {
      // Not found
    }
    
    // Check for Git
    try {
      this.execCommand('git --version');
      tools.git = true;
    } catch {
      // Not found
    }
    
    // Check for TypeScript
    tools.typescript = existsSync(join(process.cwd(), 'tsconfig.json'));
    
    return tools;
  }

  /**
   * Discover project files
   */
  private discoverProjectFiles(cwd: string): ProjectFiles {
    const files: ProjectFiles = {};
    
    // package.json
    try {
      const packagePath = join(cwd, 'package.json');
      if (existsSync(packagePath)) {
        const content = readFileSync(packagePath, 'utf-8');
        files.packageJson = JSON.parse(content);
      }
    } catch {
      // Ignore parse errors
    }
    
    // tsconfig.json
    try {
      const tsconfigPath = join(cwd, 'tsconfig.json');
      if (existsSync(tsconfigPath)) {
        const content = readFileSync(tsconfigPath, 'utf-8');
        files.tsconfig = JSON.parse(content);
      }
    } catch {
      // Ignore parse errors
    }
    
    // README
    const readmeFiles = ['README.md', 'readme.md', 'README.MD'];
    for (const readmeFile of readmeFiles) {
      const readmePath = join(cwd, readmeFile);
      if (existsSync(readmePath)) {
        files.readme = readFileSync(readmePath, 'utf-8').substring(0, 1000);
        break;
      }
    }
    
    // Docker
    files.dockerfile = existsSync(join(cwd, 'Dockerfile'));
    files.dockerCompose = existsSync(join(cwd, 'docker-compose.yml')) ||
                          existsSync(join(cwd, 'docker-compose.yaml'));
    
    // Git
    files.gitignore = existsSync(join(cwd, '.gitignore'));
    
    return files;
  }

  /**
   * Get parent directories
   */
  private getParentDirectories(cwd: string): string[] {
    const parents: string[] = [];
    let current = cwd;
    
    for (let i = 0; i < 3; i++) {
      const parent = resolve(current, '..');
      if (parent === current) break;
      
      try {
        const entries = readdirSync(parent, { withFileTypes: true });
        const dirs = entries
          .filter(e => e.isDirectory())
          .map(e => e.name);
        parents.push(...dirs);
        current = parent;
      } catch {
        break;
      }
    }
    
    return parents;
  }

  /**
   * Get child directories
   */
  private getChildDirectories(cwd: string): string[] {
    try {
      const entries = readdirSync(cwd, { withFileTypes: true });
      return entries
        .filter(e => e.isDirectory() && !e.name.startsWith('.') && e.name !== 'node_modules')
        .map(e => e.name);
    } catch {
      return [];
    }
  }

  /**
   * Execute a command and return output
   */
  private execCommand(command: string): string {
    const { execSync } = require('child_process');
    return execSync(command, { encoding: 'utf-8', stdio: ['pipe', 'pipe', 'ignore'] });
  }
}
