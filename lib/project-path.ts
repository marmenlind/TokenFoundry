export function validProjectPath(path: string): boolean {
  return !!path && !/[\\:?#]/u.test(path) && !path.split('').some(character => character.charCodeAt(0) < 32 || character.charCodeAt(0) === 127) &&
    !path.split('/').some(part => !part || part === '.' || part === '..' || part.toLowerCase() === '.git');
}

